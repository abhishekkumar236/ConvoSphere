import { z } from "zod";

/**
 * call:{roomId} in Redis: which media node hosts the room's call. Claimed by CallPlacement on
 * join-call; expires 120 s after the last join-call unless the node keeps it alive (step 3).
 *   { "node": "media-1", "startedAt": "2026-12-03T10:00:00.000Z" }
 */
export const CallSchema = z.object({
  node: z.string(),
  startedAt: z.iso.datetime(),
});

export type CallState = z.infer<typeof CallSchema>;
