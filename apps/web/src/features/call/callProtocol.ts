import type { types } from "mediasoup-client";
import { z } from "zod";

// What the browser receives from a media node over its WebSocket, checked before use.
// Mirrors packages/types/src/media/Signaling.ts and apps/media-service (Session, Call, Participant).
// mediasoup's own parameters (RTP, DTLS, ICE) are only checked to be objects here:
// mediasoup-client checks every field when it uses them.

/** An object handed to mediasoup-client as `T`. */
const mediaParams = <T>() => z.custom<T>((value) => typeof value === "object" && value !== null);

/** A reply to a request: { id, ok: true, data } | { id, ok: false, error }. id is null when the request was unreadable. */
export const NodeReplySchema = z.discriminatedUnion("ok", [
  z.object({ id: z.number().int(), ok: z.literal(true), data: z.unknown() }),
  z.object({
    id: z.number().int().nullable(),
    ok: z.literal(false),
    error: z.object({ code: z.string(), message: z.string() }),
  }),
]);

/** A notification: { event, data }. */
export const NodeEventEnvelopeSchema = z.object({ event: z.string(), data: z.unknown() });

export const CallParticipantSchema = z.object({
  userId: z.number().int(),
  username: z.string(),
  role: z.enum(["host", "member"]),
});

export const JoinReplySchema = z.object({
  you: CallParticipantSchema,
  routerRtpCapabilities: mediaParams<types.RtpCapabilities>(),
  /** Everyone else already in the call. */
  participants: z.array(CallParticipantSchema),
  activeSpeaker: z.number().int().nullable(),
});

export const TransportReplySchema = z.object({
  id: z.string(),
  iceParameters: mediaParams<types.IceParameters>(),
  iceCandidates: z.array(mediaParams<types.IceCandidate>()),
  dtlsParameters: mediaParams<types.DtlsParameters>(),
});

export const ProduceReplySchema = z.object({ id: z.string() });
export const EmptyReplySchema = z.object({});

const Kind = z.enum(["audio", "video"]);
const AboutConsumer = z.object({ consumerId: z.string(), userId: z.number().int(), kind: Kind });

export const NodeEventSchema = z.discriminatedUnion("event", [
  z.object({ event: z.literal("participant-joined"), data: CallParticipantSchema }),
  z.object({ event: z.literal("participant-left"), data: z.object({ userId: z.number().int() }) }),
  z.object({
    event: z.literal("consumer-added"),
    data: z.object({
      id: z.string(),
      producerId: z.string(),
      userId: z.number().int(),
      kind: Kind,
      rtpParameters: mediaParams<types.RtpParameters>(),
      producerPaused: z.boolean(),
    }),
  }),
  z.object({ event: z.literal("consumer-closed"), data: z.object({ consumerId: z.string() }) }),
  z.object({ event: z.literal("producer-paused"), data: AboutConsumer }),
  z.object({ event: z.literal("producer-resumed"), data: AboutConsumer }),
  z.object({
    event: z.literal("consumer-layers-changed"),
    data: z.object({ consumerId: z.string(), spatialLayer: z.number().int().nullable() }),
  }),
  z.object({ event: z.literal("active-speaker"), data: z.object({ userId: z.number().int() }) }),
  // The node ends the session: one of these, then the socket closes.
  z.object({ event: z.literal("removed"), data: z.object({ reason: z.enum(["not-a-member", "room-deleted"]) }) }),
  z.object({ event: z.literal("replaced"), data: z.object({}) }),
  z.object({ event: z.literal("call-failed"), data: z.object({}) }),
  z.object({ event: z.literal("node-stopping"), data: z.object({}) }),
]);

export type CallParticipant = z.infer<typeof CallParticipantSchema>;
export type JoinReply = z.infer<typeof JoinReplySchema>;
export type NodeEvent = z.infer<typeof NodeEventSchema>;
