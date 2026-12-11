import { z } from "zod";

// What the browser receives over MQTT, checked before use (it comes from the network).
// Mirrors packages/types (EnterRoomResult, RoomEvent, CallEvent, ...): those are TypeScript types
// only, so the runtime checks live here.

/** On users/{clientId}/inbox: { commandId, command, ok: true, data } | { ..., ok: false, error }. */
export const ReplySchema = z.discriminatedUnion("ok", [
  z.object({ commandId: z.string().nullable(), ok: z.literal(true), data: z.unknown() }),
  z.object({
    commandId: z.string().nullable(),
    ok: z.literal(false),
    error: z.object({ code: z.string(), message: z.string() }),
  }),
]);

export const ParticipantSchema = z.object({ id: z.number().int(), username: z.string(), enteredAt: z.string() });

export const ChatMessageSchema = z.object({
  /** "<ms since 1970>-<n>", e.g. "1764064800000-0": orders messages. */
  id: z.string().regex(/^\d{1,15}-\d{1,15}$/),
  sender: z.object({ id: z.number().int(), username: z.string() }),
  text: z.string(),
  sentAt: z.string(),
});

const CallSummarySchema = z.object({ startedAt: z.string(), participants: z.number().int() });

export const EnterRoomResultSchema = z.object({
  roomToken: z.string().min(1),
  /** Seconds the room token is valid. */
  expiresIn: z.number().positive(),
  room: z.object({
    id: z.number().int(),
    title: z.string(),
    description: z.string(),
    hostId: z.number().int(),
    access: z.enum(["open", "invite_only"]),
  }),
  membership: z.object({ role: z.enum(["host", "member"]) }),
  topics: z.object({ events: z.string().min(1) }),
  participants: z.array(ParticipantSchema),
  // Missing from room-service builds older than calls (before 2026-12-07): read as "no call".
  call: CallSummarySchema.nullable().default(null),
});

export const GetMessagesResultSchema = z.object({ messages: z.array(ChatMessageSchema), hasMore: z.boolean() });
export const SendMessageResultSchema = z.object({ id: z.string(), sentAt: z.string() });
export const JoinCallResultSchema = z.object({
  ticket: z.string().min(1),
  expiresIn: z.number().positive(),
  node: z.object({ id: z.string(), url: z.url({ protocol: /^wss?$/ }) }),
});
export const EmptySchema = z.unknown();

/** On rooms/{id}/events: room events (room-service) and call events (the media node). */
export const RoomEventSchema = z.discriminatedUnion("event", [
  z.object({
    event: z.literal("participant-entered"),
    user: z.object({ id: z.number().int(), username: z.string() }),
    enteredAt: z.string(),
  }),
  z.object({ event: z.literal("participant-exited"), user: z.object({ id: z.number().int() }) }),
  z.object({ event: z.literal("message-sent"), message: ChatMessageSchema }),
  z.object({ event: z.literal("call-started"), startedAt: z.string() }),
  z.object({
    event: z.literal("call-joined"),
    user: z.object({ id: z.number().int(), username: z.string() }),
    participants: z.number().int(),
  }),
  z.object({ event: z.literal("call-left"), user: z.object({ id: z.number().int() }), participants: z.number().int() }),
  z.object({ event: z.literal("call-ended"), reason: z.string() }),
]);

export type Participant = z.infer<typeof ParticipantSchema>;
export type ChatMessage = z.infer<typeof ChatMessageSchema>;
export type CallSummary = z.infer<typeof CallSummarySchema>;
export type EnterRoomResult = z.infer<typeof EnterRoomResultSchema>;
export type GetMessagesResult = z.infer<typeof GetMessagesResultSchema>;
export type JoinCallResult = z.infer<typeof JoinCallResultSchema>;
export type RoomEvent = z.infer<typeof RoomEventSchema>;
