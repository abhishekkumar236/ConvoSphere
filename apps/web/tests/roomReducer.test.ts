import { describe, expect, it } from "vitest";
import { EnterRoomResultSchema } from "@/features/realtime/protocol";
import { compareMessageIds, initialRoomState, roomReducer, type RoomState } from "@/features/room/roomReducer";
import { enterResult, message } from "./fakeRoomService";

const entered = roomReducer(initialRoomState, { type: "entered", result: EnterRoomResultSchema.parse(enterResult()) });

describe("compareMessageIds", () => {
  it("orders by time, then by sequence number as numbers, not text", () => {
    const ids = ["1701-0", "1700-10", "1700-2"];
    expect(ids.toSorted(compareMessageIds)).toEqual(["1700-2", "1700-10", "1701-0"]);
  });
});

describe("roomReducer", () => {
  it("entering makes the room ready with its people, host and role", () => {
    expect(entered).toMatchObject({ status: "ready", role: "member", hostId: 9, call: null });
    expect(entered.participants.map((p) => p.id)).toEqual([1]);
  });

  it("keeps the chat oldest first, once per id, whatever order pages and events arrive in", () => {
    let state = roomReducer(entered, {
      type: "messages",
      page: "latest",
      messages: [message("1700-3"), message("1700-2")],
      hasMore: true,
    });
    state = roomReducer(state, { type: "event", event: { event: "message-sent", message: message("1700-3") } });
    state = roomReducer(state, { type: "event", event: { event: "message-sent", message: message("1700-4") } });
    state = roomReducer(state, { type: "messages", page: "earlier", messages: [message("1700-1")], hasMore: false });

    expect(state.messages.map((m) => m.id)).toEqual(["1700-1", "1700-2", "1700-3", "1700-4"]);
    expect(state.hasEarlier).toBe(false);
  });

  it("a duplicate message returns the same state, so React doesn't re-render", () => {
    const state = roomReducer(entered, { type: "messages", page: "latest", messages: [message("1700-1")], hasMore: false });
    const again = roomReducer(state, { type: "event", event: { event: "message-sent", message: message("1700-1") } });
    expect(again.messages).toBe(state.messages);
  });

  it("catching up ('after' pages) never changes whether there is earlier history", () => {
    const state = roomReducer(entered, { type: "messages", page: "latest", messages: [message("1700-1")], hasMore: true });
    const caughtUp = roomReducer(state, { type: "messages", page: "after", messages: [message("1700-2")], hasMore: false });
    expect(caughtUp.hasEarlier).toBe(true);
  });

  it("lists someone once even when they enter again (token renewal), and removes them on exit", () => {
    const asha = { event: "participant-entered" as const, user: { id: 2, username: "asha" }, enteredAt: "2026-12-10T10:01:00Z" };
    let state = roomReducer(entered, { type: "event", event: asha });
    state = roomReducer(state, { type: "event", event: asha });
    expect(state.participants.map((p) => p.id)).toEqual([1, 2]);

    state = roomReducer(state, { type: "event", event: { event: "participant-exited", user: { id: 2 } } });
    expect(state.participants.map((p) => p.id)).toEqual([1]);
  });

  it("follows the call: started, joined, left, ended", () => {
    let state = roomReducer(entered, { type: "event", event: { event: "call-started", startedAt: "2026-12-10T10:05:00Z" } });
    state = roomReducer(state, {
      type: "event",
      event: { event: "call-joined", user: { id: 2, username: "asha" }, participants: 2 },
    });
    expect(state.call).toEqual({ startedAt: "2026-12-10T10:05:00Z", participants: 2 });

    state = roomReducer(state, { type: "event", event: { event: "call-left", user: { id: 2 }, participants: 1 } });
    expect(state.call?.participants).toBe(1);

    state = roomReducer(state, { type: "event", event: { event: "call-ended", reason: "empty" } });
    expect(state.call).toBeNull();
  });

  it("a room that is gone stays gone when the connection changes", () => {
    const gone: RoomState = roomReducer(entered, { type: "gone" });
    expect(roomReducer(gone, { type: "connection", status: "reconnecting" }).status).toBe("gone");
  });

  it("entering again after a reconnect replaces the people list with the server's", () => {
    const withAsha = roomReducer(entered, {
      type: "event",
      event: { event: "participant-entered", user: { id: 2, username: "asha" }, enteredAt: "x" },
    });
    const reconnecting = roomReducer(withAsha, { type: "connection", status: "reconnecting" });
    const back = roomReducer(reconnecting, { type: "entered", result: EnterRoomResultSchema.parse(enterResult()) });
    expect(back.status).toBe("ready");
    expect(back.participants.map((p) => p.id)).toEqual([1]);
  });
});
