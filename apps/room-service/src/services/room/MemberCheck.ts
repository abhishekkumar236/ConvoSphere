import { PermanentError } from "../../errors.js";

/**
 * The membership check shared by the Lua scripts of room commands (chat, join-call), and how
 * their replies are read. Same checks and codes as enter-room.
 */
export class MemberCheck {
  /**
   * Lua, put at the start of a script: is user KEYS[1] a member of room ARGV[1], and does room
   * KEYS[2] exist? Returns {"error", code} when not. Leaves `user` (decoded user:{id}) and `now`
   * (Redis time, ms) for the rest of the script.
   */
  static readonly LUA = `
  local rawUser = redis.call("GET", KEYS[1])
  if not rawUser then return {"error", "HANDSHAKE_REQUIRED"} end
  local decoded, user = pcall(cjson.decode, rawUser)
  if not decoded or type(user) ~= "table" or type(user.rooms) ~= "table"
     or type(user.username) ~= "string" then
    return {"error", "HANDSHAKE_REQUIRED"}
  end
  local roomId, member = tonumber(ARGV[1]), false
  for _, id in ipairs(user.rooms) do
    if id == roomId then member = true break end
  end
  if not member or redis.call("EXISTS", KEYS[2]) == 0 then return {"error", "ROOM_NOT_FOUND"} end
  local time = redis.call("TIME")
  local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
`;

  /** The codes LUA can return, with the message the user gets. */
  static readonly MESSAGES: Readonly<Record<string, string>> = {
    HANDSHAKE_REQUIRED: "Call POST /users/handshake again",
    ROOM_NOT_FOUND: "Room not found",
  };

  /**
   * {"ok", ...rest} → rest. {"error", code} with a code in `messages` → PermanentError.
   * Anything else → a plain Error, so the command is retried.
   *   okReply(["ok", "1764-0", […]], MemberCheck.MESSAGES) → ["1764-0", […]]
   */
  static okReply(reply: unknown, messages: Readonly<Record<string, string>>): unknown[] {
    if (!Array.isArray(reply)) throw new Error("Unexpected reply from a room script");
    const [status, ...rest] = reply;
    if (status === "ok") return rest;
    const code = rest[0];
    const message = typeof code === "string" && Object.hasOwn(messages, code) ? messages[code] : undefined;
    if (status === "error" && typeof code === "string" && typeof message === "string") {
      throw new PermanentError(code, message);
    }
    throw new Error("Unexpected reply from a room script");
  }
}
