import { Device, FakeHandler, testFakeParameters } from "mediasoup-client";
import type { z } from "zod";
import type { SignalingData, SignalingMethod } from "types";
import type { NodeEvent } from "@/features/call/callProtocol";
import type { CallSessionDeps } from "@/features/call/CallSession";
import type { LocalTracks } from "@/features/call/LocalMedia";
import { SignalingError, type NodeLink, type SocketEnd } from "@/features/call/SignalingClient";

/**
 * A WebSocket for SignalingClient: records what's sent; the test plays the node.
 *   socket.reply(1, { ... }); socket.event("active-speaker", { userId: 2 }); socket.closeFromNode(4003);
 */
export class FakeSocket extends EventTarget {
  readyState: number = WebSocket.OPEN;
  readonly sent: Array<{ id: number; method: string; data: unknown }> = [];

  send(text: string): void {
    this.sent.push(JSON.parse(text) as { id: number; method: string; data: unknown });
  }

  close(code = 1000): void {
    this.closeFromNode(code);
  }

  /** A message from the node. */
  receive(message: unknown): void {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
  }

  reply(id: number, data: unknown): void {
    this.receive({ id, ok: true, data });
  }

  fail(id: number, code: string): void {
    this.receive({ id, ok: false, error: { code, message: `refused: ${code}` } });
  }

  event(event: string, data: unknown): void {
    this.receive({ event, data });
  }

  closeFromNode(code: number): void {
    if (this.readyState === WebSocket.CLOSED) return;
    this.readyState = WebSocket.CLOSED;
    // Node has no CloseEvent: an Event with the one field SignalingClient reads.
    this.dispatchEvent(Object.assign(new Event("close"), { code }));
  }

  /** SignalingClient only uses addEventListener, send, close and readyState, all above. */
  asWebSocket(): WebSocket {
    return this as unknown as WebSocket;
  }
}

/** What the node answers: data, an error code, or nothing at all (never replies). */
export type NodeAnswer = { data: unknown } | { code: string } | "silent";

/**
 * A media node behind CallSession, as a NodeLink. Answers like apps/media-service unless the
 * test overrides a method in `answers`; `requests` keeps every request in order.
 */
export class FakeNodeLink implements NodeLink {
  readonly requests: Array<{ method: SignalingMethod; data: unknown }> = [];
  closed = false;
  private eventListener: ((event: NodeEvent) => void) | undefined;
  private closeListener: ((end: SocketEnd) => void) | undefined;
  /** Unanswered ("silent") requests: they fail with CLOSED when the socket closes, as in SignalingClient. */
  private readonly unanswered: Array<(error: SignalingError) => void> = [];

  constructor(readonly answers: Partial<Record<SignalingMethod, () => NodeAnswer>> = {}) {}

  async request<M extends SignalingMethod, T>(method: M, data: SignalingData<M>, schema: z.ZodType<T>): Promise<T> {
    if (this.closed) throw new SignalingError("CLOSED", `${method}: the connection closed`);
    this.requests.push({ method, data });
    const answer = this.answers[method]?.() ?? { data: FakeNodeLink.defaultAnswer(method, data) };
    if (answer === "silent") return new Promise<T>((_resolve, reject) => this.unanswered.push(reject));
    if ("code" in answer) throw new SignalingError(answer.code, `${method}: refused`);
    return schema.parse(answer.data);
  }

  onEvent(listener: (event: NodeEvent) => void): void {
    this.eventListener = listener;
  }

  onClose(listener: (end: SocketEnd) => void): void {
    this.closeListener = listener;
  }

  close(): void {
    this.closed = true;
  }

  /** A notification from the node. */
  emit(event: NodeEvent): void {
    this.eventListener?.(event);
  }

  /** The node closes the socket (or the network drops it). */
  closeFromNode(end: SocketEnd): void {
    this.closed = true;
    for (const reject of this.unanswered.splice(0)) reject(new SignalingError("CLOSED", "the connection closed"));
    this.closeListener?.(end);
  }

  methods(): SignalingMethod[] {
    return this.requests.map((r) => r.method);
  }

  static defaultAnswer(method: SignalingMethod, data: unknown): unknown {
    switch (method) {
      case "join":
        return {
          you: { userId: 1, username: "me", role: "host" },
          routerRtpCapabilities: testFakeParameters.generateRouterRtpCapabilities(),
          participants: [{ userId: 2, username: "asha", role: "member" }],
          activeSpeaker: null,
        };
      case "create-transport":
        return testFakeParameters.generateTransportRemoteParameters();
      case "produce":
        return { id: `producer-${(data as { kind: string }).kind}` };
      default:
        return {};
    }
  }
}

/** A local track for produce(): the fields mediasoup-client reads (id, kind, readyState, enabled, stop, events). */
export class FakeTrack extends EventTarget {
  readonly id = crypto.randomUUID();
  readyState: "live" | "ended" = "live";
  enabled = true;

  constructor(readonly kind: "audio" | "video") {
    super();
  }

  stop(): void {
    this.readyState = "ended";
  }

  asTrack(): MediaStreamTrack {
    return this as unknown as MediaStreamTrack;
  }
}

/** A real mediasoup-client Device on its fake handler: real transports and producers, no browser. */
export const fakeDevice = async (): Promise<Device> =>
  new Device({ handlerFactory: FakeHandler.createFactory(testFakeParameters) });

/** CallSession's deps around `node`, with a mic and camera, and a ticket for ws://node.test/ws. */
export function callDeps(node: FakeNodeLink, overrides: Partial<CallSessionDeps> = {}) {
  const tracks = { audio: new FakeTrack("audio"), video: new FakeTrack("video") };
  const local: LocalTracks = { audio: tracks.audio.asTrack(), video: tracks.video.asTrack() };
  const deps: CallSessionDeps = {
    getTicket: async () => ({ ticket: "ticket-1", expiresIn: 60, node: { id: "media-1", url: "ws://node.test/ws" } }),
    openMedia: async () => local,
    connect: async () => node,
    createDevice: fakeDevice,
    ...overrides,
  };
  return { deps, tracks };
}

/** Lets queued promises and timers run. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
