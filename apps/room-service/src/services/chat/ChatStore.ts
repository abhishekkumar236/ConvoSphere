import type { RedisClient } from "helpers";
import { RedisKeyFactory, type ChatMessage, type GetMessagesResult } from "types";
import { MemberCheck } from "../room/MemberCheck.js";

/**
 * KEYS: user:{id}, room:{id}, room:{id}:messages, chat:cmd:{room}:{user}:{commandId}
 * ARGV: roomId, userId, text, ttlMs
 * → {"ok", id, {fields}} (new, or the one this command already created) | {"error", code}
 */
const SEND = `${MemberCheck.LUA}
  local existing = redis.call("GET", KEYS[4])
  if existing then
    local entries = redis.call("XRANGE", KEYS[3], existing, existing)
    if #entries == 0 then return {"error", "MESSAGE_EXPIRED"} end
    return {"ok", existing, entries[1][2]}
  end
  local ttl = tonumber(ARGV[4])
  local fields = {"s", ARGV[2], "u", user.username, "t", ARGV[3]}
  local id = redis.call("XADD", KEYS[3], "MINID", tostring(now - ttl), "*", unpack(fields))
  redis.call("PEXPIRE", KEYS[3], ttl)
  redis.call("SET", KEYS[4], id, "PX", ttl)
  return {"ok", id, fields}
`;

/**
 * KEYS: user:{id}, room:{id}, room:{id}:messages
 * ARGV: roomId, before ("" = none), after ("" = none), count, ttlMs
 * → {"ok", entries} | {"error", code}. Entries younger than ttl only, even if not trimmed yet.
 *   after  → oldest first, from just after `after`
 *   before → newest first, from just before `before` (or the newest)
 */
const LIST = `${MemberCheck.LUA}
  local oldest = now - tonumber(ARGV[5])
  local count = tonumber(ARGV[4])
  if ARGV[3] ~= "" then
    local afterMs = tonumber(string.match(ARGV[3], "^(%d+)-"))
    local from = afterMs < oldest and tostring(oldest) or "(" .. ARGV[3]
    return {"ok", redis.call("XRANGE", KEYS[3], from, "+", "COUNT", count)}
  end
  local to = ARGV[2] ~= "" and "(" .. ARGV[2] or "+"
  return {"ok", redis.call("XREVRANGE", KEYS[3], to, tostring(oldest), "COUNT", count)}
`;

const MESSAGES = { ...MemberCheck.MESSAGES, MESSAGE_EXPIRED: "This message has expired" };

/**
 * The room's temporary chat in Redis: the only code that reads or writes chat keys.
 *   room:{id}:messages                  stream, entries {s: sender id, u: username, t: text}
 *   chat:cmd:{room}:{user}:{commandId}  → the message id that command created
 * Both live 48 h: each send drops messages older than that and resets the stream's expiry, so a
 * quiet room's chat is gone 48 h after its last message. Each call is one Lua script (atomic):
 * the membership check, the duplicate check and the write can't interleave with another call.
 */
export class ChatStore {
  /** How long a message lives. Fixed in the code (decision 2026-11-25). */
  static readonly TTL_MS = 48 * 60 * 60 * 1000;

  private readonly redis: RedisClient;

  constructor(redis: RedisClient) {
    this.redis = redis;
  }

  /**
   * Stores `text` from `userId` in `roomId`, or returns the message this command already
   * stored (a retry). Throws PermanentError HANDSHAKE_REQUIRED / ROOM_NOT_FOUND.
   */
  async send(roomId: number, userId: number, commandId: string, text: string): Promise<ChatMessage> {
    const room = String(roomId);
    const reply = await this.redis.runScript(
      SEND,
      [
        RedisKeyFactory.User(String(userId)),
        RedisKeyFactory.room(room),
        RedisKeyFactory.roomMessages(room),
        RedisKeyFactory.chatCommand(room, String(userId), commandId),
      ],
      [room, String(userId), text, String(ChatStore.TTL_MS)]
    );

    const [id, fields] = MemberCheck.okReply(reply, MESSAGES);
    const message = typeof id === "string" ? this.toMessage(id, fields) : null;
    if (!message) throw new Error(`Unexpected send-message reply from Redis for room ${roomId}`);
    return message;
  }

  /** Up to `limit` messages (see the LIST script for the order) and whether there are more. */
  async list(
    roomId: number,
    userId: number,
    page: { before?: string | undefined; after?: string | undefined; limit: number }
  ): Promise<GetMessagesResult> {
    // Nothing is older than "0-0", and Redis refuses "(0-0" as a range end.
    if (page.before === "0-0") return { messages: [], hasMore: false };

    const room = String(roomId);
    const reply = await this.redis.runScript(
      LIST,
      [RedisKeyFactory.User(String(userId)), RedisKeyFactory.room(room), RedisKeyFactory.roomMessages(room)],
      [room, page.before ?? "", page.after ?? "", String(page.limit + 1), String(ChatStore.TTL_MS)]
    );

    const [entries] = MemberCheck.okReply(reply, MESSAGES);
    if (!Array.isArray(entries)) throw new Error(`Unexpected get-messages reply from Redis for room ${roomId}`);
    const messages = entries.flatMap((entry: unknown) => {
      const message = Array.isArray(entry) && typeof entry[0] === "string" ? this.toMessage(entry[0], entry[1]) : null;
      if (!message) console.error(`[CHAT] Skipped an unreadable message in room ${roomId}`);
      return message ? [message] : [];
    });

    return { messages: messages.slice(0, page.limit), hasMore: entries.length > page.limit };
  }

  /** A stream entry → ChatMessage, or null when it doesn't have the expected fields. */
  private toMessage(id: string, fields: unknown): ChatMessage | null {
    if (!Array.isArray(fields)) return null;
    const values = new Map<unknown, unknown>();
    for (let i = 0; i + 1 < fields.length; i += 2) values.set(fields[i], fields[i + 1]);
    const senderId = values.get("s");
    const username = values.get("u");
    const text = values.get("t");
    const sentMs = Number(id.split("-")[0]);
    if (
      typeof senderId !== "string" ||
      !/^[1-9]\d*$/.test(senderId) ||
      typeof username !== "string" ||
      typeof text !== "string" ||
      !Number.isSafeInteger(sentMs)
    ) {
      return null;
    }

    return {
      id,
      sender: { id: Number(senderId), username },
      text,
      sentAt: new Date(sentMs).toISOString(),
    };
  }
}
