import type { RedisClient } from "helpers";
import { RedisKeyFactory } from "types";
import type { CallRegistry } from "../calls/CallRegistry.js";

/**
 * KEYS: room:{roomId}, then user:{id} of each person in the call. ARGV: roomId, then their ids (same order).
 * → {"room-deleted"} | {"ok", id of each person whose user:{id}.rooms no longer has the room}
 * A missing or unreadable user:{id} is not counted as "left" (it says nothing about membership).
 */
const CHECK = `
  if redis.call("EXISTS", KEYS[1]) == 0 then return {"room-deleted"} end
  local roomId, gone = tonumber(ARGV[1]), {"ok"}
  for i = 2, #KEYS do
    local raw = redis.call("GET", KEYS[i])
    if raw then
      local decoded, user = pcall(cjson.decode, raw)
      if decoded and type(user) == "table" and type(user.rooms) == "table" then
        local member = false
        for _, id in ipairs(user.rooms) do
          if id == roomId then member = true break end
        end
        if not member then table.insert(gone, tonumber(ARGV[i])) end
      end
    end
  end
  return gone
`;

/**
 * Every 30 s, for each call on this node: is the room still there, and is everyone in the call
 * still a member? (The api updates user:{id}.rooms and room:{id} on leave and delete; it can't
 * reach the node, TD-20.) One Redis script per call.
 *   room deleted        → the call closes; everyone gets removed {reason: "room-deleted"}
 *   someone left it     → they get removed {reason: "not-a-member"}, their socket closes
 * Redis down → logged once, tried again next round; calls go on.
 */
export class MembershipCheck {
  static readonly INTERVAL_MS = 30_000;

  private readonly redis: RedisClient;
  private readonly calls: CallRegistry;
  private timer: NodeJS.Timeout | null = null;
  private failing = false;

  constructor(redis: RedisClient, calls: CallRegistry) {
    this.redis = redis;
    this.calls = calls;
  }

  start(): void {
    this.timer = setInterval(() => void this.checkAll(), MembershipCheck.INTERVAL_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async checkAll(): Promise<void> {
    try {
      for (const call of this.calls.all) {
        const members = call.memberIds;
        if (call.closed || members.length === 0) continue;
        const reply = await this.redis.runScript(
          CHECK,
          [RedisKeyFactory.room(String(call.roomId)), ...members.map((id) => RedisKeyFactory.User(String(id)))],
          [String(call.roomId), ...members.map(String)]
        );
        if (!Array.isArray(reply)) throw new Error("Unexpected reply from the membership script");
        const [status, ...gone] = reply;
        if (status === "room-deleted") {
          call.close("room-deleted");
          continue;
        }
        for (const userId of gone) {
          if (typeof userId === "number") call.remove(userId, "not-a-member");
        }
      }
      if (this.failing) console.info("[MEMBERSHIP] Checking memberships again");
      this.failing = false;
    } catch (error) {
      if (!this.failing) console.error("[MEMBERSHIP] Could not check memberships:", (error as Error).message);
      this.failing = true;
    }
  }
}
