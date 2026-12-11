import type { z } from "zod";
import type { CommandType } from "types";
import {
  EnterRoomResultSchema,
  GetMessagesResultSchema,
  JoinCallResultSchema,
  SendMessageResultSchema,
  type ChatMessage,
  type JoinCallResult,
  type RoomEvent,
} from "@/features/realtime/protocol";
import {
  CommandError,
  type ConnectionState,
  type RealtimeClient,
  type RealtimeLogin,
  type RoomPass,
} from "@/features/realtime/RealtimeClient";
import { compareMessageIds, type RoomAction } from "./roomReducer";

export interface RoomSessionDeps {
  /** A fresh handshake (Server Action). */
  login: () => Promise<RealtimeLogin>;
  connect: (login: RealtimeLogin) => Promise<RealtimeClient>;
}

const PAGE_SIZE = 50;
/** Renew the room token and the MQTT password at 80 % of their lifetime. */
const RENEW_AT = 0.8;
/** Catching up after a reconnect: at most this many pages of 100 (a long outage shows "earlier"). */
const CATCH_UP_PAGES = 10;

export const CONNECT_FAILED = "Couldn't reach ConvoSphere's live service. Check your connection, then try again.";

/**
 * Everything about being in one room, outside React:
 *   start → handshake → connect → enter-room → latest messages
 *   every 80 % of the token's life → new handshake + enter-room again (fresh tokens)
 *   reconnected → enter-room again + messages after the newest one seen
 *   stop → exit-room, disconnect
 * Reports through `dispatch` (roomReducer). One instance per room page.
 */
export class RoomSession {
  private client: RealtimeClient | null = null;
  private pass: RoomPass | null = null;
  private eventsTopic: string | null = null;
  private stopEvents: (() => Promise<void>) | null = null;
  private renewTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private newestId: string | null = null;
  private oldestId: string | null = null;

  constructor(
    private readonly roomId: number,
    private readonly dispatch: (action: RoomAction) => void,
    private readonly deps: RoomSessionDeps,
  ) {}

  async start(): Promise<void> {
    this.dispatch({ type: "connecting" });
    try {
      const login = await this.deps.login();
      if (this.stopped) return;
      const client = await this.deps.connect(login);
      if (this.stopped) {
        await client.close();
        return;
      }
      this.client = client;
      client.onStateChange((state) => this.onConnectionState(state));
      // Subscribed before entering, so nothing said in between is missed.
      await this.listen(`rooms/${this.roomId}/events`);
      if (await this.enter()) await this.loadLatest();
    } catch (error) {
      this.fail(error);
    }
  }

  /** After the person joined over REST: enter again. */
  async enterAfterJoin(): Promise<void> {
    this.dispatch({ type: "connecting" });
    try {
      if (await this.enter()) await this.loadLatest();
    } catch (error) {
      this.fail(error);
    }
  }

  async sendMessage(text: string): Promise<void> {
    await this.roomCommand("send-message", { text }, SendMessageResultSchema);
    // The message itself arrives as a message-sent event, to everyone including the sender.
  }

  async loadEarlier(): Promise<void> {
    if (!this.oldestId) return;
    const page = await this.roomCommand("get-messages", { before: this.oldestId, limit: PAGE_SIZE }, GetMessagesResultSchema);
    this.track(page.messages);
    this.dispatch({ type: "messages", page: "earlier", messages: page.messages, hasMore: page.hasMore });
  }

  /** A ticket for the room's call and the media node hosting it. */
  joinCall(): Promise<JoinCallResult> {
    return this.roomCommand("join-call", {}, JoinCallResultSchema);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.renewTimer);
    const { client, pass } = this;
    if (!client) return;
    // Best effort: tell the room we left, then disconnect. Nothing waits for this.
    void (async () => {
      if (pass) await client.fire("exit-room", {}, pass).catch(() => undefined);
      await client.close().catch(() => undefined);
    })();
  }

  private requireClient(): RealtimeClient {
    if (!this.client) throw new CommandError("CLOSED", "Not connected");
    return this.client;
  }

  private async listen(topic: string): Promise<void> {
    if (this.eventsTopic === topic) return;
    await this.stopEvents?.();
    this.stopEvents = await this.requireClient().subscribeRoom(topic, (event) => this.onEvent(event));
    this.eventsTopic = topic;
  }

  /** enter-room. True when in; false when the room exists for others but not for this person. */
  private async enter(): Promise<boolean> {
    const client = this.requireClient();
    const send = () => client.send("enter-room", { roomId: this.roomId }, EnterRoomResultSchema);

    let result: z.infer<typeof EnterRoomResultSchema>;
    try {
      result = await this.retryWithFreshLogin(send);
    } catch (error) {
      if (error instanceof CommandError && error.code === "ROOM_NOT_FOUND") {
        // Not a member, or no such room: the page asked the api, which knows the room exists.
        this.dispatch({ type: "not-member" });
        return false;
      }
      throw error;
    }
    if (this.stopped) return false;

    this.pass = { roomId: this.roomId, session: result.roomToken };
    await this.listen(result.topics.events);
    this.dispatch({ type: "entered", result });
    this.scheduleRenewal(result.expiresIn);
    return true;
  }

  /**
   * Runs `send`; when it times out (room-service drops commands with an expired password without
   * replying) or asks for a handshake, does a new handshake and runs it once more.
   */
  private async retryWithFreshLogin<T>(send: () => Promise<T>): Promise<T> {
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof CommandError) || (error.code !== "TIMEOUT" && error.code !== "HANDSHAKE_REQUIRED")) throw error;
      this.requireClient().updateLogin(await this.deps.login());
      return await send();
    }
  }

  /**
   * A command about this room. Same commandId on the retry, so room-service runs it once.
   * A timeout may mean an expired room token: new handshake + enter-room, then once more.
   */
  private async roomCommand<T>(command: CommandType, data: unknown, schema: z.ZodType<T>): Promise<T> {
    const client = this.requireClient();
    const commandId = crypto.randomUUID();
    const send = () => {
      if (!this.pass) throw new CommandError("NOT_IN_ROOM", "Not in the room");
      return client.send(command, data, schema, this.pass, commandId);
    };

    try {
      return await send();
    } catch (error) {
      if (!(error instanceof CommandError)) throw error;
      if (error.code === "ROOM_NOT_FOUND") {
        this.dispatch({ type: "gone" });
        throw error;
      }
      if (error.code !== "TIMEOUT" && error.code !== "HANDSHAKE_REQUIRED") throw error;
      client.updateLogin(await this.deps.login());
      if (!(await this.enter())) throw error;
      return await send();
    }
  }

  private async loadLatest(): Promise<void> {
    const page = await this.roomCommand("get-messages", { limit: PAGE_SIZE }, GetMessagesResultSchema);
    this.track(page.messages);
    this.dispatch({ type: "messages", page: "latest", messages: page.messages, hasMore: page.hasMore });
  }

  /** After a reconnect: the messages sent while away, oldest first, page by page. */
  private async catchUp(): Promise<void> {
    if (!this.newestId) return this.loadLatest();
    for (let pageNumber = 0; pageNumber < CATCH_UP_PAGES; pageNumber++) {
      const page = await this.roomCommand("get-messages", { after: this.newestId, limit: 100 }, GetMessagesResultSchema);
      this.track(page.messages);
      this.dispatch({ type: "messages", page: "after", messages: page.messages, hasMore: page.hasMore });
      if (!page.hasMore || page.messages.length === 0) return;
    }
  }

  private scheduleRenewal(expiresInSeconds: number): void {
    clearTimeout(this.renewTimer);
    this.renewTimer = setTimeout(() => void this.renew(), expiresInSeconds * 1000 * RENEW_AT);
  }

  private async renew(): Promise<void> {
    try {
      this.requireClient().updateLogin(await this.deps.login());
      await this.enter();
    } catch (error) {
      // The next command retries with fresh tokens anyway.
      console.warn("[room] Renewing the room token failed", error);
      if (!this.stopped) this.scheduleRenewal(30);
    }
  }

  private onConnectionState(state: ConnectionState): void {
    if (this.stopped) return;
    if (state === "connected") {
      void (async () => {
        try {
          if (await this.enter()) await this.catchUp();
        } catch (error) {
          this.fail(error);
        }
      })();
      return;
    }
    this.dispatch({ type: "connection", status: state });
  }

  private onEvent(event: RoomEvent): void {
    if (event.event === "message-sent") this.track([event.message]);
    this.dispatch({ type: "event", event });
  }

  /** Remembers the oldest and newest message ids seen, for "earlier" and catching up. */
  private track(messages: ChatMessage[]): void {
    for (const { id } of messages) {
      if (!this.newestId || compareMessageIds(id, this.newestId) > 0) this.newestId = id;
      if (!this.oldestId || compareMessageIds(id, this.oldestId) < 0) this.oldestId = id;
    }
  }

  private fail(error: unknown): void {
    if (this.stopped) return;
    console.error("[room]", error);
    this.dispatch({ type: "failed", error: CONNECT_FAILED });
  }
}
