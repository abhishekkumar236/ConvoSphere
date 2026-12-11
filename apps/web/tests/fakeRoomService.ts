import { EventEmitter } from "node:events";
import type { MqttClient } from "mqtt";
import { RealtimeClient, type RealtimeLogin } from "@/features/realtime/RealtimeClient";

/** A command as the browser publishes it on users/{clientId}/cmd. */
export interface SentCommand {
  commandId: string;
  token: { clientId: string; password: string; roomId?: string; session?: string };
  command: string;
  data: Record<string, unknown>;
}

/** What room-service does with a command: reply ok, reply with an error, or drop it silently. */
export type Answer = { ok: true; data: unknown } | { ok: false; code: string } | "drop";

/**
 * The part of MqttClient that RealtimeClient uses, with room-service behind it:
 *   const mqtt = new FakeMqtt((command) => ({ ok: true, data: {...} }));
 * `log` keeps every subscribe and publish in order.
 */
export class FakeMqtt extends EventEmitter {
  readonly options: { password?: string } = {};
  connected = true;
  readonly log: Array<{ kind: "subscribe"; topic: string } | { kind: "publish"; command: SentCommand }> = [];

  constructor(public answer: (command: SentCommand) => Answer) {
    super();
  }

  get commands(): SentCommand[] {
    return this.log.flatMap((entry) => (entry.kind === "publish" ? [entry.command] : []));
  }

  async subscribeAsync(topic: string): Promise<void> {
    this.log.push({ kind: "subscribe", topic });
  }

  async unsubscribeAsync(): Promise<void> {}

  async endAsync(): Promise<void> {
    this.connected = false;
  }

  async publishAsync(_topic: string, payload: string): Promise<void> {
    const command = JSON.parse(payload) as SentCommand;
    this.log.push({ kind: "publish", command });
    const answer = this.answer(command);
    if (answer === "drop") return;
    const reply = answer.ok
      ? { commandId: command.commandId, command: command.command, ok: true, data: answer.data }
      : { commandId: command.commandId, command: command.command, ok: false, error: { code: answer.code, message: answer.code } };
    // Replies arrive later, like over the network.
    setTimeout(() => this.deliver(`users/${command.token.clientId}/inbox`, reply), 0);
  }

  /** A message from the broker. */
  deliver(topic: string, json: unknown): void {
    this.emit("message", topic, new TextEncoder().encode(JSON.stringify(json)));
  }

  asMqttClient(): MqttClient {
    // Only the members above are used by RealtimeClient; the cast stands in for the rest.
    return this as unknown as MqttClient;
  }
}

export function login(password = "pw-1"): RealtimeLogin {
  return { url: "ws://broker.test/ws", clientId: "user-1", username: "user-1", password };
}

export function client(mqtt: FakeMqtt, timeoutMs = 50): RealtimeClient {
  return new RealtimeClient(mqtt.asMqttClient(), login(), timeoutMs);
}

export function message(id: string, senderId = 2, text = `message ${id}`) {
  return { id, sender: { id: senderId, username: `person-${senderId}` }, text, sentAt: "2026-12-10T10:00:00.000Z" };
}

export function enterResult(overrides: { participants?: unknown[]; roomToken?: string } = {}) {
  return {
    roomToken: overrides.roomToken ?? "room-token-1",
    expiresIn: 600,
    room: { id: 7, title: "Night sky", description: "Stars", image: null, hostId: 9, access: "open" },
    membership: { role: "member" },
    topics: { events: "rooms/7/events" },
    participants: overrides.participants ?? [{ id: 1, username: "me", enteredAt: "2026-12-10T10:00:00.000Z" }],
    call: null,
  };
}
