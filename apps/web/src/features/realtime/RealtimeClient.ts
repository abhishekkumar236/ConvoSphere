import type { IDisconnectPacket, MqttClient } from "mqtt";
import type { z } from "zod";
import type { CommandType } from "types";
import { ReplySchema, RoomEventSchema, type RoomEvent } from "./protocol";

/** The handshake's MQTT login, plus where the broker is. */
export interface RealtimeLogin {
  url: string;
  /** "user-42": also the MQTT client id. */
  clientId: string;
  username: string;
  password: string;
}

/** A room command's credentials: the room and its room token (from enter-room). */
export interface RoomPass {
  roomId: number;
  session: string;
}

/** connected → reconnecting (network lost, MQTT.js retries) → connected; replaced = another tab took over. */
export type ConnectionState = "connected" | "reconnecting" | "replaced";

/** A command that failed: room-service's error code ("ROOM_NOT_FOUND"), or TIMEOUT / BAD_REPLY / CLOSED. */
export class CommandError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "CommandError";
  }
}

interface Pending {
  resolve: (data: unknown) => void;
  reject: (error: CommandError) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** MQTT 5 DISCONNECT reason "Session taken over": the same client id connected elsewhere. */
const SESSION_TAKEN_OVER = 142;

/**
 * One MQTT connection for this person: sends commands on users/{clientId}/cmd and matches the
 * replies on users/{clientId}/inbox by commandId; hands room events to whoever listens.
 *   const client = await RealtimeClient.connect(login);
 *   const result = await client.send("enter-room", { roomId: 7 }, EnterRoomResultSchema);
 */
export class RealtimeClient {
  private readonly pending = new Map<string, Pending>();
  private readonly roomListeners = new Map<string, (event: RoomEvent) => void>();
  private stateListener: ((state: ConnectionState) => void) | undefined;
  private replaced = false;
  private readonly decoder = new TextDecoder();

  constructor(
    private readonly mqtt: MqttClient,
    private login: RealtimeLogin,
    private readonly timeoutMs = 10_000,
  ) {
    mqtt.on("message", (topic, payload) => this.onMessage(topic, this.decoder.decode(payload)));
    // `connect` fires again after every successful reconnect.
    mqtt.on("connect", () => this.setState("connected"));
    mqtt.on("offline", () => this.setState("reconnecting"));
    mqtt.on("disconnect", (packet: IDisconnectPacket) => {
      if (packet.reasonCode !== SESSION_TAKEN_OVER) return;
      // Another tab of the same person connected with the same client id. Reconnecting would
      // kick that tab out in turn, forever: stop here instead.
      this.replaced = true;
      this.setState("replaced");
      void this.close();
    });
  }

  /** Opens the connection (MQTT.js is loaded here, so only pages that connect download it). */
  static async connect(login: RealtimeLogin): Promise<RealtimeClient> {
    const { connectAsync } = await import("mqtt");
    const mqtt = await connectAsync(login.url, {
      clientId: login.clientId,
      username: login.username,
      password: login.password,
      protocolVersion: 5,
      // No stored session on the broker: after a reconnect the app catches up itself.
      clean: true,
      reconnectPeriod: 2_000,
      connectTimeout: 10_000,
    });
    const client = new RealtimeClient(mqtt, login);
    await mqtt.subscribeAsync(client.inboxTopic, { qos: 1 });
    return client;
  }

  get clientId(): string {
    return this.login.clientId;
  }

  private get inboxTopic(): string {
    return `users/${this.login.clientId}/inbox`;
  }

  /** A fresh handshake: used for the next commands, and for the next reconnect. */
  updateLogin(login: RealtimeLogin): void {
    this.login = login;
    this.mqtt.options.password = login.password;
  }

  onStateChange(listener: (state: ConnectionState) => void): void {
    this.stateListener = listener;
  }

  /**
   * Sends a command and waits for its reply's data, checked with `schema`. Keep the same
   * `commandId` to re-send a command safely (room-service processes it once).
   * room-service drops commands with an invalid or expired token WITHOUT replying: that
   * surfaces here as TIMEOUT.
   */
  async send<T>(
    command: CommandType,
    data: unknown,
    schema: z.ZodType<T>,
    room?: RoomPass,
    commandId: string = crypto.randomUUID(),
  ): Promise<T> {
    if (this.replaced) throw new CommandError("CLOSED", "Disconnected: the room is open somewhere else");

    const reply = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(commandId);
        reject(new CommandError("TIMEOUT", `No reply to ${command} within ${this.timeoutMs / 1000} s`));
      }, this.timeoutMs);
      this.pending.set(commandId, { resolve, reject, timer });
    });
    await this.publish(command, data, room, commandId);

    const parsed = schema.safeParse(await reply);
    if (!parsed.success) throw new CommandError("BAD_REPLY", `Unexpected reply to ${command}`);
    return parsed.data;
  }

  /** Sends a command without waiting for its reply (e.g. exit-room while leaving the page). */
  async fire(command: CommandType, data: unknown, room?: RoomPass): Promise<void> {
    if (this.replaced) return;
    await this.publish(command, data, room, crypto.randomUUID());
  }

  /** Receives a room's events until the returned function is called. */
  async subscribeRoom(topic: string, listener: (event: RoomEvent) => void): Promise<() => Promise<void>> {
    this.roomListeners.set(topic, listener);
    await this.mqtt.subscribeAsync(topic, { qos: 1 });
    return async () => {
      this.roomListeners.delete(topic);
      if (this.mqtt.connected) await this.mqtt.unsubscribeAsync(topic).catch(() => undefined);
    };
  }

  /** Fails every waiting command and closes the connection. */
  async close(): Promise<void> {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new CommandError("CLOSED", "The connection was closed"));
      this.pending.delete(id);
    }
    this.roomListeners.clear();
    await this.mqtt.endAsync();
  }

  private async publish(command: CommandType, data: unknown, room: RoomPass | undefined, commandId: string) {
    const message = {
      commandId,
      token: {
        clientId: this.login.clientId,
        password: this.login.password,
        ...(room ? { roomId: String(room.roomId), session: room.session } : {}),
      },
      command,
      data,
    };
    // QoS 1: kept and re-sent by MQTT.js across a reconnect.
    await this.mqtt.publishAsync(`users/${this.login.clientId}/cmd`, JSON.stringify(message), { qos: 1 });
  }

  private onMessage(topic: string, text: string): void {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      console.warn(`[realtime] Ignored a message that isn't JSON on ${topic}`);
      return;
    }

    if (topic === this.inboxTopic) {
      const reply = ReplySchema.safeParse(json);
      if (!reply.success || reply.data.commandId === null) return;
      const pending = this.pending.get(reply.data.commandId);
      if (!pending) return; // Timed out already, or a duplicate reply.
      clearTimeout(pending.timer);
      this.pending.delete(reply.data.commandId);
      if (reply.data.ok) pending.resolve(reply.data.data);
      else pending.reject(new CommandError(reply.data.error.code, reply.data.error.message));
      return;
    }

    const listener = this.roomListeners.get(topic);
    const event = RoomEventSchema.safeParse(json);
    if (listener && event.success) listener(event.data);
  }

  private setState(state: ConnectionState): void {
    if (this.replaced && state !== "replaced") return;
    this.stateListener?.(state);
  }
}
