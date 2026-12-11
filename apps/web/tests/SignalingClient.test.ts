import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { EmptyReplySchema, ProduceReplySchema } from "@/features/call/callProtocol";
import { SignalingClient, SignalingError, type SocketEnd } from "@/features/call/SignalingClient";
import { FakeSocket } from "./fakeMediaNode";

function connected(timeoutMs = 1_000) {
  const socket = new FakeSocket();
  return { socket, client: new SignalingClient(socket.asWebSocket(), timeoutMs) };
}

describe("SignalingClient", () => {
  it("numbers each request and resolves with its reply, checked", async () => {
    const { socket, client } = connected();
    const first = client.request("produce", { kind: "audio", rtpParameters: {} }, ProduceReplySchema);
    const second = client.request("resume-consumer", { consumerId: "c-1" }, EmptyReplySchema);

    expect(socket.sent).toEqual([
      { id: 1, method: "produce", data: { kind: "audio", rtpParameters: {} } },
      { id: 2, method: "resume-consumer", data: { consumerId: "c-1" } },
    ]);
    // Replies can come in any order: matched by id.
    socket.reply(2, {});
    socket.reply(1, { id: "producer-1" });
    await expect(first).resolves.toEqual({ id: "producer-1" });
    await expect(second).resolves.toEqual({});
  });

  it("rejects with the node's error code", async () => {
    const { socket, client } = connected();
    const join = client.request("join", { ticket: "t" }, z.object({}));
    socket.fail(1, "CALL_FULL");
    await expect(join).rejects.toMatchObject({ name: "SignalingError", code: "CALL_FULL" });
  });

  it("rejects a reply that doesn't match what the method returns", async () => {
    const { socket, client } = connected();
    const produce = client.request("produce", { kind: "video", rtpParameters: {} }, ProduceReplySchema);
    socket.reply(1, { nope: true });
    await expect(produce).rejects.toMatchObject({ code: "BAD_REPLY" });
  });

  it("times out a request the node never answers", async () => {
    const { client } = connected(30);
    await expect(client.request("leave", {}, EmptyReplySchema)).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("ignores replies to requests it didn't send", async () => {
    const { socket, client } = connected();
    const pending = client.request("leave", {}, EmptyReplySchema);
    socket.reply(99, {});
    socket.receive({ id: null, ok: false, error: { code: "INVALID_REQUEST", message: "Not JSON" } });
    socket.reply(1, {});
    await expect(pending).resolves.toEqual({});
  });

  it("hands checked events to the listener and skips unknown or malformed ones", () => {
    const { socket, client } = connected();
    const events = vi.fn<(event: unknown) => void>();
    client.onEvent(events);

    socket.event("active-speaker", { userId: 2 });
    socket.event("something-new", { x: 1 });
    socket.event("participant-left", { userId: "two" });
    socket.event("removed", { reason: "room-deleted" });

    expect(events.mock.calls.map(([event]) => event)).toEqual([
      { event: "active-speaker", data: { userId: 2 } },
      { event: "removed", data: { reason: "room-deleted" } },
    ]);
  });

  it.each<[number, SocketEnd]>([
    [1000, "left"],
    [1001, "node-stopping"],
    [4003, "replaced"],
    [4004, "call-failed"],
    [4005, "removed"],
    [1006, "lost"],
  ])("close code %i → %s, and open requests fail with CLOSED", async (code, end) => {
    const { socket, client } = connected();
    const closes = vi.fn<(end: SocketEnd) => void>();
    client.onClose(closes);
    const pending = client.request("set-layout", { tiles: [] }, EmptyReplySchema);

    socket.closeFromNode(code);

    await expect(pending).rejects.toMatchObject({ code: "CLOSED" });
    expect(closes).toHaveBeenCalledWith(end);
  });

  it("refuses requests once closed, without sending them", async () => {
    const { socket, client } = connected();
    socket.closeFromNode(1006);
    await expect(client.request("leave", {}, EmptyReplySchema)).rejects.toBeInstanceOf(SignalingError);
    expect(socket.sent).toEqual([]);
  });
});
