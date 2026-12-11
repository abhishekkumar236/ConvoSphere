import type { z } from "zod";
import type { SignalingData, SignalingMethod } from "types";
import { NodeEventEnvelopeSchema, NodeEventSchema, NodeReplySchema, type NodeEvent } from "./callProtocol";

/** A request that failed: the node's error code ("CALL_FULL"), or TIMEOUT / CLOSED / CONNECT_FAILED. */
export class SignalingError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "SignalingError";
  }
}

/** Why the socket closed: the node's close code (apps/media-service Session.ts), or "lost" for anything else. */
export type SocketEnd =
  | "left"
  | "node-stopping"
  | "join-timeout"
  | "join-refused"
  | "replaced"
  | "call-failed"
  | "removed"
  | "lost";

const CLOSE_CODES: Record<number, SocketEnd> = {
  1000: "left",
  1001: "node-stopping",
  4001: "join-timeout",
  4002: "join-refused",
  4003: "replaced",
  4004: "call-failed",
  4005: "removed",
};

/** What CallSession needs from the node's socket (a fake in tests). */
export interface NodeLink {
  request<M extends SignalingMethod, T>(method: M, data: SignalingData<M>, schema: z.ZodType<T>): Promise<T>;
  onEvent(listener: (event: NodeEvent) => void): void;
  onClose(listener: (end: SocketEnd) => void): void;
  close(): void;
}

interface Pending {
  method: string;
  resolve: (data: unknown) => void;
  reject: (error: SignalingError) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * The WebSocket to one media node. Requests carry a number; the reply carries it back:
 *   const link = await SignalingClient.connect("ws://localhost:4443/ws");
 *   const reply = await link.request("join", { ticket }, JoinReplySchema);
 * Notifications ({ event, data }) go to onEvent; when the socket closes, every open request
 * fails with CLOSED and onClose hears why.
 */
export class SignalingClient implements NodeLink {
  static readonly CONNECT_TIMEOUT_MS = 10_000;
  static readonly REQUEST_TIMEOUT_MS = 10_000;

  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private eventListener: ((event: NodeEvent) => void) | undefined;
  private closeListener: ((end: SocketEnd) => void) | undefined;

  constructor(
    private readonly socket: WebSocket,
    private readonly timeoutMs = SignalingClient.REQUEST_TIMEOUT_MS,
  ) {
    socket.addEventListener("message", (event) => this.onMessage(event.data));
    socket.addEventListener("close", (event) => this.onSocketClose(event.code));
  }

  static connect(url: string, timeoutMs = SignalingClient.CONNECT_TIMEOUT_MS): Promise<SignalingClient> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      const timer = setTimeout(() => {
        socket.close();
        reject(new SignalingError("TIMEOUT", "The call server didn't answer"));
      }, timeoutMs);
      socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve(new SignalingClient(socket));
        },
        { once: true },
      );
      // Before "open" only: the browser gives no detail (on purpose), so neither can we.
      socket.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          reject(new SignalingError("CONNECT_FAILED", "Couldn't reach the call server"));
        },
        { once: true },
      );
    });
  }

  request<M extends SignalingMethod, T>(method: M, data: SignalingData<M>, schema: z.ZodType<T>): Promise<T> {
    if (this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new SignalingError("CLOSED", "Not connected to the call server"));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new SignalingError("TIMEOUT", `${method}: no reply`));
      }, this.timeoutMs);
      this.pending.set(id, {
        method,
        timer,
        reject,
        resolve: (reply) => {
          const parsed = schema.safeParse(reply);
          if (parsed.success) resolve(parsed.data);
          else reject(new SignalingError("BAD_REPLY", `Unexpected reply to ${method}`));
        },
      });
      this.socket.send(JSON.stringify({ id, method, data }));
    });
  }

  onEvent(listener: (event: NodeEvent) => void): void {
    this.eventListener = listener;
  }

  onClose(listener: (end: SocketEnd) => void): void {
    this.closeListener = listener;
  }

  close(): void {
    this.socket.close(1000);
  }

  private onMessage(raw: unknown): void {
    let json: unknown;
    try {
      json = JSON.parse(typeof raw === "string" ? raw : "");
    } catch {
      console.warn("[call] The call server sent something that isn't JSON");
      return;
    }

    const envelope = NodeEventEnvelopeSchema.safeParse(json);
    if (envelope.success) {
      const event = NodeEventSchema.safeParse(json);
      // Events this app doesn't know (a newer node) are skipped, not fatal.
      if (event.success) this.eventListener?.(event.data);
      else console.warn(`[call] Skipped the event "${envelope.data.event}"`);
      return;
    }

    const reply = NodeReplySchema.safeParse(json);
    if (!reply.success) {
      console.warn("[call] Unexpected message from the call server");
      return;
    }
    const pending = reply.data.id === null ? undefined : this.pending.get(reply.data.id);
    if (!pending || reply.data.id === null) {
      if (!reply.data.ok) console.warn(`[call] The call server refused a request: ${reply.data.error.code}`);
      return;
    }
    this.pending.delete(reply.data.id);
    clearTimeout(pending.timer);
    if (reply.data.ok) pending.resolve(reply.data.data);
    else pending.reject(new SignalingError(reply.data.error.code, `${pending.method}: ${reply.data.error.message}`));
  }

  private onSocketClose(code: number): void {
    for (const { method, timer, reject } of this.pending.values()) {
      clearTimeout(timer);
      reject(new SignalingError("CLOSED", `${method}: the connection closed`));
    }
    this.pending.clear();
    this.closeListener?.(CLOSE_CODES[code] ?? "lost");
  }
}
