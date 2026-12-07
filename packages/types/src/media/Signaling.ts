import { z } from "zod";

/**
 * The media node's WebSocket protocol (docs/media-service-plan.md, "Signaling protocol").
 * JSON, one message per frame:
 *   app → node   { "id": 7, "method": "produce", "data": { … } }
 *   node → app   { "id": 7, "ok": true, "data": { … } } | { "id": 7, "ok": false, "error": { code, message } }
 *   node → app   { "event": "consumer-added", "data": { … } }          (no id: a notification)
 */

/** A request id chosen by the app; the reply carries it back. */
const RequestId = z.number().int().min(0).max(2 ** 31);
/** mediasoup ids are UUIDs. */
const MediaId = z.string().max(64);
/** mediasoup parameters (DTLS, RTP): only the outer shape here; mediasoup checks every field. */
const MediaParams = z.record(z.string(), z.unknown());

/** First pass: enough to reply to (id) and to pick the method's schema. */
export const SignalingEnvelopeSchema = z.object({
  id: RequestId,
  method: z.string().max(40),
  data: z.unknown(),
});

/** The data of each method. Unknown methods are refused with INVALID_REQUEST. */
export const SignalingRequestData = {
  join: z.object({ ticket: z.string().max(2048) }),
  "create-transport": z.object({ direction: z.enum(["send", "recv"]) }),
  "connect-transport": z.object({ transportId: MediaId, dtlsParameters: MediaParams }),
  produce: z.object({ kind: z.enum(["audio", "video"]), rtpParameters: MediaParams }),
  "pause-producer": z.object({ producerId: MediaId }),
  "resume-producer": z.object({ producerId: MediaId }),
  "close-producer": z.object({ producerId: MediaId }),
  /** The app's receive capabilities (mediasoup-client device.rtpCapabilities): start receiving others. */
  "start-receiving": z.object({ rtpCapabilities: MediaParams }),
  "resume-consumer": z.object({ consumerId: MediaId }),
  /**
   * What this screen shows, sent whenever it changes. Cameras not listed are paused, and closed
   * after 30 s hidden. Before the first set-layout: the first 9 cameras, small.
   *   { "tiles": [{ "userId": 43, "size": "large", "pinned": true }, { "userId": 44, "size": "small" }] }
   */
  "set-layout": z.object({
    tiles: z
      .array(
        z.object({
          userId: z.number().int().positive(),
          size: z.enum(["large", "medium", "small"]),
          pinned: z.boolean().default(false),
        })
      )
      .max(15),
  }),
  leave: z.object({}),
} as const;

export type SignalingMethod = keyof typeof SignalingRequestData;
/** The checked data of one method: SignalingData<"produce"> = { kind, rtpParameters }. */
export type SignalingData<M extends SignalingMethod> = z.infer<(typeof SignalingRequestData)[M]>;

/** Stable error codes in { ok: false, error: { code } }. */
export type SignalingErrorCode =
  | "INVALID_REQUEST" // bad JSON, unknown method, wrong data, parameters mediasoup refused
  | "TICKET_INVALID" // forged, expired, for another node, or used before: get a new one (join-call)
  | "WRONG_NODE" // the room's call is no longer on this node: send join-call again
  | "NOT_ALLOWED" // not joined yet, joined already, a second mic or camera, …
  | "NOT_FOUND" // no such transport / producer / consumer of yours
  | "CALL_FULL"
  | "RATE_LIMITED"
  | "TEMPORARY_FAILURE" // Redis unreachable: try again
  | "INTERNAL";

/** One tile of set-layout. */
export type LayoutTile = SignalingData<"set-layout">["tiles"][number];
export type TileSize = LayoutTile["size"];

/** Someone in the call, as the others see them. */
export interface CallParticipantInfo {
  userId: number;
  username: string;
  role: "host" | "member";
}

/**
 * Why the node ended a session (sent as an event, then the socket closes).
 *   removed: { "reason": "not-a-member" | "room-deleted" } (membership re-check, every 30 s)
 */
export type SessionEndReason = "replaced" | "call-failed" | "node-stopping" | "removed";
export type RemovedReason = "not-a-member" | "room-deleted";
