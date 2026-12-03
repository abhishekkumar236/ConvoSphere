import { z } from "zod";

/**
 * media:node:{id} in Redis: a media node saying "I'm alive, this busy". Written every few
 * seconds with a short expiry, so a node that stops (crash, network) disappears on its own.
 * Call placement reads it to choose a node (docs/media-service-plan.md).
 *   { "id": "media-1", "url": "wss://node-1.media.example.com/ws", "workers": 2, "calls": 0,
 *     "consumers": 0, "draining": false, "updatedAt": "2026-12-02T10:00:00.000Z" }
 */
export const MediaNodeSchema = z.object({
  id: z.string(),
  /** Where apps open the signaling WebSocket. */
  url: z.string(),
  /** Workers alive right now. 0 = can't host anything. */
  workers: z.number().int().min(0),
  calls: z.number().int().min(0),
  consumers: z.number().int().min(0),
  /** true = finishing its calls before stopping: take no new ones. */
  draining: z.boolean(),
  updatedAt: z.iso.datetime(),
});

export type MediaNode = z.infer<typeof MediaNodeSchema>;
