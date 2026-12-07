/**
 * What every app in a room receives about the room's call, on MQTT rooms/{roomId}/events (next to
 * RoomEvent). Published by the media node hosting the call; at most once each (lost while
 * RabbitMQ is down: the enter-room reply's `call` is the state to trust after a reconnect).
 *   { "event": "call-started", "roomId": 7, "startedAt": "2026-12-07T10:00:00.000Z" }
 *   { "event": "call-joined", "roomId": 7, "user": { "id": 42, "username": "asha" }, "participants": 2 }
 *   { "event": "call-left", "roomId": 7, "user": { "id": 42 }, "participants": 1 }
 *   { "event": "call-ended", "roomId": 7, "reason": "empty" }
 * call-ended reasons: empty (nobody for 30 s), call-failed (its worker died: apps may rejoin),
 * node-stopping (apps may rejoin), room-deleted.
 */
export type CallEvent =
  | { event: "call-started"; roomId: number; startedAt: string }
  | { event: "call-joined"; roomId: number; user: { id: number; username: string }; participants: number }
  | { event: "call-left"; roomId: number; user: { id: number }; participants: number }
  | { event: "call-ended"; roomId: number; reason: "empty" | "call-failed" | "node-stopping" | "room-deleted" };
