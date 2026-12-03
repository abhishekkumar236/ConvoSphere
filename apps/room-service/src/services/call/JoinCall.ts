import { CallTicketService, type CallPlacement, type RedisClient } from "helpers";
import { ClientId, JoinCallCommandSchema, RedisKeyFactory, type IBaseCommand, type JoinCallResult } from "types";
import { PermanentError } from "../../errors.js";
import type { IEvent, IResult } from "../IEvent.js";
import { MemberCheck } from "../room/MemberCheck.js";
import { RoomCommand } from "../room/RoomCommand.js";

/**
 * KEYS: user:{id}, room:{id}. ARGV: roomId.
 * → {"ok", username, host_id (0 when unreadable)} | {"error", code}
 */
const ACCESS = `${MemberCheck.LUA}
  local decoded, room = pcall(cjson.decode, redis.call("GET", KEYS[2]))
  local hostId = 0
  if decoded and type(room) == "table" and type(room.host_id) == "number" then hostId = room.host_id end
  return {"ok", user.username, hostId}
`;

const MESSAGES = {
  ...MemberCheck.MESSAGES,
  MEDIA_UNAVAILABLE: "No media server can take this call right now; try again in a minute",
};

/**
 * A ticket for the room's audio/video call (token.roomId), and the media node hosting it:
 *   1. member of the room, room exists (Redis), else HANDSHAKE_REQUIRED / ROOM_NOT_FOUND
 *   2. CallPlacement: the node already hosting the call, or the least loaded one, else
 *      MEDIA_UNAVAILABLE
 *   3. reply { ticket, expiresIn, node: { id, url } }: the app opens node.url and sends the ticket
 * Safe to repeat: a retry gets the same node and a new ticket (each ticket is single use).
 */
export class JoinCall implements IEvent {
  private readonly redis: RedisClient;
  private readonly placement: CallPlacement;
  private readonly tickets: CallTicketService;

  constructor(redis: RedisClient, placement: CallPlacement, tickets: CallTicketService) {
    this.redis = redis;
    this.placement = placement;
    this.tickets = tickets;
  }

  async process(command: IBaseCommand): Promise<IResult> {
    if (!JoinCallCommandSchema.safeParse(command).success) {
      throw new PermanentError("INVALID_COMMAND", "data must be an object");
    }
    const roomId = RoomCommand.roomId(command);
    const userId = ClientId.toUserId(command.token.clientId);

    const reply = await this.redis.runScript(
      ACCESS,
      [RedisKeyFactory.User(String(userId)), RedisKeyFactory.room(String(roomId))],
      [String(roomId)]
    );
    const [username, hostId] = MemberCheck.okReply(reply, MESSAGES);
    if (typeof username !== "string" || typeof hostId !== "number") {
      throw new Error(`Unexpected join-call reply from Redis for room ${roomId}`);
    }

    const placed = await this.placement.place(roomId);
    if (!placed) throw new PermanentError("MEDIA_UNAVAILABLE", MESSAGES.MEDIA_UNAVAILABLE);
    if (placed.claimed) console.info(`[CALL] Room ${roomId}'s call placed on ${placed.node.id}`);

    const ticket = this.tickets.sign({
      sub: userId,
      username,
      roomId,
      node: placed.node.id,
      role: hostId === userId ? "host" : "member",
    });
    const result: JoinCallResult = {
      ticket,
      expiresIn: CallTicketService.TTL_SECONDS,
      node: { id: placed.node.id, url: placed.node.url },
    };
    return { data: result };
  }
}
