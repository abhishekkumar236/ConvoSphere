import { z } from "zod";

/**
 * What a call ticket says (signed by room-service on join-call, checked by the media node):
 *   { "sub": 42, "username": "asha", "roomId": 7, "node": "media-1", "role": "member",
 *     "jti": "5f0c…", "exp": 1764720060 }
 * exp is in seconds since 1970, like JWT.
 */
export const CallTicketPayloadSchema = z.object({
  /** The user's id. */
  sub: z.number().int().positive(),
  /** Shown to the others in the call, so the node needs no lookup. */
  username: z.string(),
  roomId: z.number().int().positive(),
  /** The only node that accepts it. */
  node: z.string(),
  /** host = the room's host_id (later: can mute or remove others). */
  role: z.enum(["host", "member"]),
  /** Random per ticket: the node accepts each one once. */
  jti: z.uuid(),
  exp: z.number().int().positive(),
});

export type CallTicketPayload = z.infer<typeof CallTicketPayloadSchema>;
