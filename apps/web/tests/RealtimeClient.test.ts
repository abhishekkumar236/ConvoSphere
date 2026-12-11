import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { RoomEvent } from "@/features/realtime/protocol";
import { CommandError, type ConnectionState } from "@/features/realtime/RealtimeClient";
import { client, FakeMqtt, login, message } from "./fakeRoomService";

const Echo = z.object({ value: z.number() });

describe("RealtimeClient", () => {
  it("sends a command with the MQTT login and room token, and returns its reply's data", async () => {
    const mqtt = new FakeMqtt(() => ({ ok: true, data: { value: 1 } }));
    const realtime = client(mqtt);

    await expect(realtime.send("send-message", { text: "hi" }, Echo, { roomId: 7, session: "rt" })).resolves.toEqual({
      value: 1,
    });
    expect(mqtt.commands[0]).toMatchObject({
      command: "send-message",
      data: { text: "hi" },
      token: { clientId: "user-1", password: "pw-1", roomId: "7", session: "rt" },
    });
  });

  it("turns an error reply into a CommandError with room-service's code", async () => {
    const realtime = client(new FakeMqtt(() => ({ ok: false, code: "ROOM_NOT_FOUND" })));
    await expect(realtime.send("enter-room", { roomId: 7 }, Echo)).rejects.toMatchObject({ code: "ROOM_NOT_FOUND" });
  });

  it("a dropped command (expired password) times out", async () => {
    const realtime = client(new FakeMqtt(() => "drop"), 20);
    await expect(realtime.send("enter-room", { roomId: 7 }, Echo)).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("a reply of the wrong shape is BAD_REPLY, not trusted", async () => {
    const realtime = client(new FakeMqtt(() => ({ ok: true, data: { value: "one" } })));
    await expect(realtime.send("enter-room", { roomId: 7 }, Echo)).rejects.toMatchObject({ code: "BAD_REPLY" });
  });

  it("ignores replies to someone else's command id", async () => {
    const mqtt = new FakeMqtt(() => "drop");
    const realtime = client(mqtt, 30);
    const sent = realtime.send("enter-room", { roomId: 7 }, Echo);
    mqtt.deliver("users/user-1/inbox", { commandId: "not-mine", command: "enter-room", ok: true, data: { value: 1 } });
    await expect(sent).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("hands checked room events to the listener and drops malformed ones", async () => {
    const mqtt = new FakeMqtt(() => "drop");
    const realtime = client(mqtt);
    const listener = vi.fn<(event: RoomEvent) => void>();
    await realtime.subscribeRoom("rooms/7/events", listener);

    mqtt.deliver("rooms/7/events", { event: "message-sent", message: message("1700-1") });
    mqtt.deliver("rooms/7/events", { event: "message-sent", message: { id: "bad" } });
    mqtt.deliver("rooms/8/events", { event: "message-sent", message: message("1700-2") });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({ event: "message-sent", message: message("1700-1") });
  });

  it("uses a renewed password for the next command and the next reconnect", async () => {
    const mqtt = new FakeMqtt(() => ({ ok: true, data: { value: 1 } }));
    const realtime = client(mqtt);
    realtime.updateLogin(login("pw-2"));
    await realtime.send("get-messages", {}, Echo);
    expect(mqtt.commands[0]?.token.password).toBe("pw-2");
    expect(mqtt.options.password).toBe("pw-2");
  });

  it("another tab taking over (reason 142) reports 'replaced' once and stops for good", async () => {
    const mqtt = new FakeMqtt(() => ({ ok: true, data: { value: 1 } }));
    const realtime = client(mqtt);
    const states: ConnectionState[] = [];
    realtime.onStateChange((state) => states.push(state));

    mqtt.emit("disconnect", { cmd: "disconnect", reasonCode: 142 });
    mqtt.emit("connect");

    expect(states).toEqual(["replaced"]);
    await expect(realtime.send("get-messages", {}, Echo)).rejects.toBeInstanceOf(CommandError);
  });

  it("other disconnects and reconnects are reported as they happen", () => {
    const mqtt = new FakeMqtt(() => "drop");
    const realtime = client(mqtt);
    const states: ConnectionState[] = [];
    realtime.onStateChange((state) => states.push(state));

    mqtt.emit("disconnect", { cmd: "disconnect", reasonCode: 139 });
    mqtt.emit("offline");
    mqtt.emit("connect");
    expect(states).toEqual(["reconnecting", "connected"]);
  });
});
