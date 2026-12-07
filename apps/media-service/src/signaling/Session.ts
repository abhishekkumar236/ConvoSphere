import { CallTicketError, type CallTicketService, type RedisClient } from "helpers";
import type { types } from "mediasoup";
import {
  CallSchema,
  RedisKeyFactory,
  SignalingEnvelopeSchema,
  SignalingRequestData,
  type SessionEndReason,
  type SignalingData,
  type SignalingMethod,
} from "types";
import type { WebSocket, RawData } from "ws";
import type { Call } from "../calls/Call.js";
import type { CallRegistry } from "../calls/CallRegistry.js";
import { Participant } from "../calls/Participant.js";
import { SignalingError } from "../errors.js";
import type { UsedTickets } from "./UsedTickets.js";

export interface SessionDeps {
  nodeId: string;
  tickets: CallTicketService;
  usedTickets: UsedTickets;
  redis: RedisClient;
  calls: CallRegistry;
}

/** A handler's result: the reply data, and work to run once the reply is sent. */
interface Handled {
  data: object;
  after?: () => Promise<void> | void;
}

/** WebSocket close codes. 4000–4999 are free for applications. */
const CLOSE = {
  left: 1000,
  "node-stopping": 1001,
  "join-timeout": 4001,
  "join-refused": 4002,
  replaced: 4003,
  "call-failed": 4004,
  removed: 4005,
} as const;

/**
 * One app's WebSocket to this node.
 *   1. `join {ticket}` within 5 s, else closed. A refused join is answered, then the socket closes
 *      (the app gets a new ticket with join-call).
 *   2. Then the media requests (SignalingRequestData), each answered with its id.
 * At most 50 requests per second (more → RATE_LIMITED, not processed). The socket closing =
 * leaving the call. Logs name the method and the error, never tickets or media parameters.
 */
export class Session {
  static readonly JOIN_TIMEOUT_MS = 5_000;
  static readonly MAX_REQUESTS_PER_SECOND = 50;

  private readonly socket: WebSocket;
  private readonly deps: SessionDeps;
  private readonly joinTimer: NodeJS.Timeout;
  private participant: Participant | null = null;
  private call: Call | null = null;
  private joining = false;
  private ended = false;
  /** Why this side closed the socket; null = the app closed it or the network dropped. */
  private closedFor: keyof typeof CLOSE | null = null;
  private windowStartMs = 0;
  private windowCount = 0;
  /** Answered the last ping (SignalingServer checks every 15 s). */
  private alive = true;

  constructor(socket: WebSocket, deps: SessionDeps) {
    this.socket = socket;
    this.deps = deps;
    this.joinTimer = setTimeout(() => this.close("join-timeout"), Session.JOIN_TIMEOUT_MS);
    socket.on("message", (data, isBinary) => void this.onMessage(data, isBinary));
    socket.on("close", () => this.onClose());
    socket.on("pong", () => (this.alive = true));
    socket.on("error", (error) => console.error("[SIGNALING] Socket error:", error.message));
  }

  /** Called every 15 s: a socket that didn't answer the previous ping is dead (no FIN, e.g. lost network). */
  checkAlive(): void {
    if (!this.alive) {
      this.socket.terminate();
      return;
    }
    this.alive = false;
    this.socket.ping();
  }

  /** The participant's link: an event to the app. */
  notify(event: string, data: object): void {
    if (this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify({ event, data }));
  }

  /** The participant's link: the server ends the session (replaced, call failed, node stopping, removed). */
  end(reason: SessionEndReason, data: object = {}): void {
    this.notify(reason, data);
    this.close(reason);
  }

  private async onMessage(raw: RawData, isBinary: boolean): Promise<void> {
    let id: number | null = null;
    try {
      if (isBinary) throw new SignalingError("INVALID_REQUEST", "Messages must be JSON text");
      let json: unknown;
      try {
        json = JSON.parse(raw.toString());
      } catch {
        throw new SignalingError("INVALID_REQUEST", "Not JSON");
      }
      const envelope = SignalingEnvelopeSchema.safeParse(json);
      if (!envelope.success) throw new SignalingError("INVALID_REQUEST", "Expected { id, method, data }");
      id = envelope.data.id;
      if (this.overLimit()) {
        throw new SignalingError("RATE_LIMITED", `At most ${Session.MAX_REQUESTS_PER_SECOND} requests per second`);
      }

      const handled = await this.handle(envelope.data.method, envelope.data.data);
      this.send({ id, ok: true, data: handled.data });
      await handled.after?.();
    } catch (error) {
      this.send({ id, ok: false, error: this.toError(error) });
    }
  }

  private async handle(method: string, data: unknown): Promise<Handled> {
    if (!Object.hasOwn(SignalingRequestData, method)) {
      throw new SignalingError("INVALID_REQUEST", "Unknown method");
    }
    if (method === "join") return this.join(this.parse("join", data).ticket);

    const participant = this.participant;
    const call = this.call;
    if (!participant || !call) throw new SignalingError("NOT_ALLOWED", "Send join first");

    switch (method as SignalingMethod) {
      case "create-transport": {
        const { direction } = this.parse("create-transport", data);
        return { data: await participant.createTransport(direction, call.placement) };
      }
      case "connect-transport": {
        const { transportId, dtlsParameters } = this.parse("connect-transport", data);
        // Shape checked by zod; mediasoup checks every field and throws TypeError (→ INVALID_REQUEST).
        await participant.connectTransport(transportId, dtlsParameters as types.DtlsParameters);
        return { data: {} };
      }
      case "produce": {
        const { kind, rtpParameters } = this.parse("produce", data);
        // As above: mediasoup validates the parameters.
        const producer = await participant.produce(kind, rtpParameters as types.RtpParameters);
        return { data: { id: producer.id }, after: () => call.producerAdded(participant, producer) };
      }
      case "pause-producer":
        await participant.producer(this.parse("pause-producer", data).producerId).pause();
        return { data: {} };
      case "resume-producer":
        await participant.producer(this.parse("resume-producer", data).producerId).resume();
        return { data: {} };
      case "close-producer":
        participant.producer(this.parse("close-producer", data).producerId).close();
        // A camera fewer: someone limited to 9 may get another one now.
        return { data: {}, after: () => call.refreshAll(participant) };
      case "start-receiving": {
        const { rtpCapabilities } = this.parse("start-receiving", data);
        // As above: mediasoup validates the capabilities in canConsume / consume.
        participant.startReceiving(rtpCapabilities as types.RtpCapabilities);
        return { data: {}, after: () => call.refresh(participant) };
      }
      case "resume-consumer":
        await participant.resumeConsumer(this.parse("resume-consumer", data).consumerId);
        return { data: {} };
      case "set-layout": {
        const { tiles } = this.parse("set-layout", data);
        return { data: {}, after: () => call.setLayout(participant, tiles) };
      }
      case "leave":
        this.parse("leave", data);
        return { data: {}, after: () => this.close("left") };
      case "join":
        throw new Error("unreachable: join is handled above");
    }
  }

  /**
   * The ticket must be genuine, unexpired, for this node and not used before, and call:{roomId}
   * must still name this node. Then the user joins the room's call (created if needed).
   */
  private async join(rawTicket: string): Promise<Handled> {
    // Refused without closing: the session that already joined goes on.
    if (this.participant || this.joining) throw new SignalingError("NOT_ALLOWED", "Already joined");
    this.joining = true;
    try {
      let ticket;
      try {
        ticket = this.deps.tickets.verify(rawTicket, this.deps.nodeId);
      } catch (error) {
        if (error instanceof CallTicketError) throw new SignalingError("TICKET_INVALID", error.message);
        throw error;
      }
      if (!this.deps.usedTickets.use(ticket.jti, ticket.exp * 1000)) {
        throw new SignalingError("TICKET_INVALID", "Call ticket refused: used before");
      }

      let claim;
      try {
        claim = await this.deps.redis.get(RedisKeyFactory.call(String(ticket.roomId)), CallSchema);
      } catch {
        throw new SignalingError("TEMPORARY_FAILURE", "Try again (send join-call again)");
      }
      if (claim?.node !== this.deps.nodeId) {
        throw new SignalingError("WRONG_NODE", "This call is not on this server any more: send join-call again");
      }

      let call = await this.deps.calls.open(ticket.roomId, claim.startedAt);
      // The call closed between open() and here (e.g. its worker died): open a new one.
      if (call.closed) call = await this.deps.calls.open(ticket.roomId, claim.startedAt);
      if (this.ended) throw new SignalingError("NOT_ALLOWED", "Socket closed");

      const participant = new Participant({ userId: ticket.sub, username: ticket.username, role: ticket.role }, this);
      const others = call.join(participant);
      this.participant = participant;
      this.call = call;
      clearTimeout(this.joinTimer);
      return {
        data: {
          you: participant.info,
          routerRtpCapabilities: call.router.rtpCapabilities,
          participants: others,
          activeSpeaker: call.activeSpeaker,
        },
      };
    } catch (error) {
      setImmediate(() => this.close("join-refused"));
      throw error;
    } finally {
      this.joining = false;
    }
  }

  private parse<M extends SignalingMethod>(method: M, data: unknown): SignalingData<M> {
    const result = SignalingRequestData[method].safeParse(data);
    if (!result.success) {
      const problems = result.error.issues.map((issue) => `${issue.path.join(".") || "data"}: ${issue.message}`);
      throw new SignalingError("INVALID_REQUEST", problems.join("; "));
    }
    // zod's result for SignalingRequestData[M] is exactly SignalingData<M>; TS can't see it through the index.
    return result.data as SignalingData<M>;
  }

  /** A fixed 1-second window: simple, and enough to stop a flood. */
  private overLimit(nowMs = Date.now()): boolean {
    if (nowMs - this.windowStartMs >= 1000) {
      this.windowStartMs = nowMs;
      this.windowCount = 0;
    }
    this.windowCount++;
    return this.windowCount > Session.MAX_REQUESTS_PER_SECOND;
  }

  /** SignalingError → its code; mediasoup's parameter errors → INVALID_REQUEST; anything else → INTERNAL (logged). */
  private toError(error: unknown): { code: string; message: string } {
    if (error instanceof SignalingError) return { code: error.code, message: error.message };
    if (error instanceof TypeError || (error instanceof Error && error.name === "UnsupportedError")) {
      return { code: "INVALID_REQUEST", message: "The media parameters were refused" };
    }
    if (error instanceof Error && error.name === "InvalidStateError") {
      return { code: "NOT_ALLOWED", message: "Not possible in the current state" };
    }
    console.error("[SIGNALING] Request failed:", error instanceof Error ? error.message : error);
    return { code: "INTERNAL", message: "Something went wrong" };
  }

  private send(message: object): void {
    if (this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify(message));
  }

  private close(why: keyof typeof CLOSE): void {
    this.ended = true;
    this.closedFor ??= why;
    if (this.socket.readyState === this.socket.OPEN || this.socket.readyState === this.socket.CONNECTING) {
      this.socket.close(CLOSE[why], why);
    }
  }

  private onClose(): void {
    this.ended = true;
    clearTimeout(this.joinTimer);
    if (this.participant && this.call) {
      this.call.leave(this.participant, this.closedFor === "left" ? "left" : "disconnected");
    }
    this.participant = null;
    this.call = null;
  }
}
