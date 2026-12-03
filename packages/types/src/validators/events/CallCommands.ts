import { z } from "zod";
import { BaseCommandSchema } from "./IBaseCommand.js";

/** { } : the call is the room's (token.roomId; join-call is a room command). */
export const JoinCallCommandSchema = BaseCommandSchema.extend({
  command: z.literal("join-call"),
  data: z.object({}),
});

export type IJoinCallCommand = z.infer<typeof JoinCallCommandSchema>;

/**
 * The join-call reply: open a WebSocket to node.url and send the ticket first, within
 * expiresIn seconds.
 *   { "ticket": "eyJ…", "expiresIn": 60, "node": { "id": "media-1", "url": "wss://…/ws" } }
 */
export interface JoinCallResult {
  ticket: string;
  expiresIn: number;
  node: { id: string; url: string };
}
