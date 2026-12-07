import { z } from "zod";

/**
 * call:{roomId} in Redis: which media node hosts the room's call. Claimed by CallPlacement on
 * join-call; expires 120 s after the last join-call unless the node keeps it alive.
 * participants: how many are in the call, written by the hosting node on every join and leave
 * (absent until the first join).
 *   { "node": "media-1", "startedAt": "2026-12-03T10:00:00.000Z", "participants": 3 }
 */
export const CallSchema = z.object({
  node: z.string(),
  startedAt: z.iso.datetime(),
  participants: z.number().int().min(0).optional(),
});

export type CallState = z.infer<typeof CallSchema>;
