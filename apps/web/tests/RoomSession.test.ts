import { afterEach, describe, expect, it, vi } from "vitest";
import type { RealtimeLogin } from "@/features/realtime/RealtimeClient";
import type { RoomAction } from "@/features/room/roomReducer";
import { RoomSession } from "@/features/room/RoomSession";
import { type Answer, client, enterResult, FakeMqtt, login, message, type SentCommand } from "./fakeRoomService";

/** room-service with a 7-message room; override per command where a test needs it. */
function roomService(overrides: Partial<Record<string, (command: SentCommand) => Answer>> = {}) {
  return (command: SentCommand): Answer => {
    const override = overrides[command.command];
    if (override) return override(command);
    switch (command.command) {
      case "enter-room":
        return { ok: true, data: enterResult() };
      case "get-messages":
        return { ok: true, data: { messages: [message("1700-7"), message("1700-6")], hasMore: true } };
      case "send-message":
        return { ok: true, data: { id: "1700-8", sentAt: "2026-12-10T10:00:00.000Z" } };
      default:
        return { ok: true, data: {} };
    }
  };
}

const sessions: RoomSession[] = [];
afterEach(() => {
  for (const session of sessions.splice(0)) session.stop();
});

function startSession(mqtt: FakeMqtt) {
  const actions: RoomAction[] = [];
  let handshakes = 0;
  // Each handshake gives a new password: pw-1, pw-2, ...
  const logins = vi.fn<() => Promise<RealtimeLogin>>(async () => login(`pw-${++handshakes}`));
  const session = new RoomSession(7, (action) => actions.push(action), {
    login: logins,
    connect: async () => client(mqtt),
  });
  sessions.push(session);
  return { session, actions, logins, types: () => actions.map((a) => a.type) };
}

describe("RoomSession", () => {
  it("subscribes to the room's events before entering, so nothing said in between is missed", async () => {
    const mqtt = new FakeMqtt(roomService());
    const { session, types } = startSession(mqtt);
    await session.start();

    const subscribed = mqtt.log.findIndex((entry) => entry.kind === "subscribe" && entry.topic === "rooms/7/events");
    const entered = mqtt.log.findIndex((entry) => entry.kind === "publish" && entry.command.command === "enter-room");
    expect(subscribed).toBeGreaterThanOrEqual(0);
    expect(subscribed).toBeLessThan(entered);
    expect(types()).toEqual(["connecting", "entered", "messages"]);
  });

  it("commands about the room carry the room token from enter-room", async () => {
    const mqtt = new FakeMqtt(roomService());
    const { session } = startSession(mqtt);
    await session.start();
    await session.sendMessage("hello");

    expect(mqtt.commands.at(-1)).toMatchObject({
      command: "send-message",
      data: { text: "hello" },
      token: { roomId: "7", session: "room-token-1" },
    });
  });

  it("not a member: says so instead of failing", async () => {
    const mqtt = new FakeMqtt(roomService({ "enter-room": () => ({ ok: false, code: "ROOM_NOT_FOUND" }) }));
    const { session, types } = startSession(mqtt);
    await session.start();
    expect(types()).toEqual(["connecting", "not-member"]);
  });

  it("a dropped command (expired tokens): new handshake, enter again, resend with the SAME command id", async () => {
    let dropped = false;
    const mqtt = new FakeMqtt(
      roomService({
        "send-message": () => {
          if (dropped) return { ok: true, data: { id: "1700-8", sentAt: "2026-12-10T10:00:00.000Z" } };
          dropped = true;
          return "drop";
        },
      }),
    );
    const { session, logins } = startSession(mqtt);
    await session.start();
    await session.sendMessage("hello");

    const sends = mqtt.commands.filter((c) => c.command === "send-message");
    expect(sends).toHaveLength(2);
    expect(sends[1]?.commandId).toBe(sends[0]?.commandId);
    expect(sends[1]?.token.password).toBe("pw-2");
    expect(logins).toHaveBeenCalledTimes(2);
    expect(mqtt.commands.filter((c) => c.command === "enter-room")).toHaveLength(2);
  });

  it("removed from the room mid-way: reports gone", async () => {
    const mqtt = new FakeMqtt(roomService({ "send-message": () => ({ ok: false, code: "ROOM_NOT_FOUND" }) }));
    const { session, types } = startSession(mqtt);
    await session.start();
    await expect(session.sendMessage("hello")).rejects.toMatchObject({ code: "ROOM_NOT_FOUND" });
    expect(types().at(-1)).toBe("gone");
  });

  it("earlier messages are asked for before the oldest one shown", async () => {
    const mqtt = new FakeMqtt(roomService());
    const { session } = startSession(mqtt);
    await session.start();
    await session.loadEarlier();
    expect(mqtt.commands.at(-1)).toMatchObject({ command: "get-messages", data: { before: "1700-6", limit: 50 } });
  });

  it("after a reconnect: enters again and catches up from the newest message seen", async () => {
    const mqtt = new FakeMqtt(roomService());
    const { session, types } = startSession(mqtt);
    await session.start();
    mqtt.deliver("rooms/7/events", { event: "message-sent", message: message("1700-9") });

    mqtt.emit("offline");
    expect(types().at(-1)).toBe("connection");
    mqtt.answer = roomService({ "get-messages": () => ({ ok: true, data: { messages: [], hasMore: false } }) });
    mqtt.emit("connect");

    await vi.waitFor(() => expect(mqtt.commands.at(-1)?.command).toBe("get-messages"));
    expect(mqtt.commands.at(-1)?.data).toEqual({ after: "1700-9", limit: 100 });
    expect(mqtt.commands.filter((c) => c.command === "enter-room")).toHaveLength(2);
  });

  it("can't connect at all: fails with a message for people, not the error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const session = new RoomSession(7, (action) => actions.push(action), {
      login: async () => login(),
      connect: async () => {
        throw new Error("ECONNREFUSED 127.0.0.1:15675");
      },
    });
    const actions: RoomAction[] = [];
    await session.start();
    expect(actions.at(-1)).toEqual({
      type: "failed",
      error: "Couldn't reach ConvoSphere's live service. Check your connection, then try again.",
    });
  });

  it("stop says goodbye to the room and disconnects", async () => {
    const mqtt = new FakeMqtt(roomService());
    const { session } = startSession(mqtt);
    await session.start();
    session.stop();
    await vi.waitFor(() => expect(mqtt.connected).toBe(false));
    expect(mqtt.commands.at(-1)).toMatchObject({ command: "exit-room", token: { session: "room-token-1" } });
  });
});
