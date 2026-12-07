import { MediaNodeSchema, RedisKeyFactory, type MediaNode } from "types";
import type { RedisClient } from "../redis/RedisClient.js";

/**
 * KEYS: media:nodes, call:{roomId}
 * ARGV: "media:node:" (heartbeat key prefix), claim ttl ms, startedAt (ISO)
 * → {"existing" | "claimed", heartbeat JSON} | {"none"}
 * Reads media:node:{id} keys it builds itself (not in KEYS): fine on one Redis, not on a cluster.
 */
const PLACE = `
  local function heartbeat(id)
    local raw = redis.call("GET", ARGV[1] .. id)
    if not raw then return nil, nil end
    local decoded, node = pcall(cjson.decode, raw)
    if not decoded or type(node) ~= "table" or type(node.workers) ~= "number"
       or type(node.calls) ~= "number" or type(node.consumers) ~= "number"
       or type(node.draining) ~= "boolean" then
      return nil, nil
    end
    return node, raw
  end

  local rawCall = redis.call("GET", KEYS[2])
  if rawCall then
    local decoded, call = pcall(cjson.decode, rawCall)
    if decoded and type(call) == "table" and type(call.node) == "string" then
      local node, raw = heartbeat(call.node)
      if node then
        redis.call("PEXPIRE", KEYS[2], ARGV[2])
        return {"existing", raw}
      end
    end
  end

  local bestId, bestRaw, bestLoad, bestCalls = nil, nil, nil, nil
  for _, id in ipairs(redis.call("SMEMBERS", KEYS[1])) do
    local node, raw = heartbeat(id)
    if not raw then
      redis.call("SREM", KEYS[1], id)
    elseif not node.draining and node.workers > 0 then
      local load = node.consumers / node.workers
      if not bestId or load < bestLoad or (load == bestLoad and node.calls < bestCalls) then
        bestId, bestRaw, bestLoad, bestCalls = id, raw, load, node.calls
      end
    end
  end
  if not bestId then return {"none"} end

  redis.call("SET", KEYS[2], cjson.encode({node = bestId, startedAt = ARGV[3]}), "PX", ARGV[2])
  return {"claimed", bestRaw}
`;

/**
 * KEYS: call:{roomId}. ARGV: node id, then "keep" + ttl ms, "count" + participants, or "release".
 * Acts only if call:{roomId} names this node → 1, else 0 (gone, or another node's now).
 */
const OWNED = `
  local raw = redis.call("GET", KEYS[1])
  if not raw then return 0 end
  local decoded, call = pcall(cjson.decode, raw)
  if not decoded or type(call) ~= "table" or call.node ~= ARGV[1] then return 0 end
  if ARGV[2] == "keep" then
    redis.call("PEXPIRE", KEYS[1], ARGV[3])
  elseif ARGV[2] == "count" then
    call.participants = tonumber(ARGV[3])
    redis.call("SET", KEYS[1], cjson.encode(call), "KEEPTTL")
  else
    redis.call("DEL", KEYS[1])
  end
  return 1
`;

/**
 * Which media node hosts a room's call. One Lua script (atomic), so two join-calls at once for
 * the same room always get the same node:
 *   1. call:{roomId} names a node whose heartbeat is still there → that node, even if it is
 *      draining (a running call is never split across nodes)
 *   2. otherwise → the live, non-draining node with workers and the fewest consumers per worker
 *      (then the fewest calls); call:{roomId} is set to it
 *   3. no such node → null
 * call:{roomId} expires CLAIM_TTL_MS after the last place(), so an unused claim goes away; the
 * hosting node keeps it alive while the call runs (keepAlive) and deletes it when the call
 * ends (release). Both touch the key only while it names that node.
 * Node ids whose heartbeat expired are removed from media:nodes on the way.
 */
export class CallPlacement {
  static readonly CLAIM_TTL_MS = 120_000;

  private readonly redis: RedisClient;

  constructor(redis: RedisClient) {
    this.redis = redis;
  }

  /** The node for roomId's call, or null when no node can take a new call. */
  async place(roomId: number): Promise<{ node: MediaNode; claimed: boolean } | null> {
    const reply = await this.redis.runScript(
      PLACE,
      [RedisKeyFactory.mediaNodes(), RedisKeyFactory.call(String(roomId))],
      [RedisKeyFactory.mediaNode(""), String(CallPlacement.CLAIM_TTL_MS), new Date().toISOString()]
    );

    if (!Array.isArray(reply)) throw new Error("Unexpected reply from the call placement script");
    const [status, raw] = reply;
    if (status === "none") return null;
    if ((status !== "existing" && status !== "claimed") || typeof raw !== "string") {
      throw new Error("Unexpected reply from the call placement script");
    }
    return { node: MediaNodeSchema.parse(JSON.parse(raw)), claimed: status === "claimed" };
  }

  /** The hosting node, while the call runs: pushes the expiry back. false = not this node's any more. */
  async keepAlive(roomId: number, nodeId: string): Promise<boolean> {
    return this.owned(roomId, [nodeId, "keep", String(CallPlacement.CLAIM_TTL_MS)]);
  }

  /** The hosting node, on every join and leave: how many are in the call (read by enter-room). Keeps the expiry. */
  async setParticipants(roomId: number, nodeId: string, count: number): Promise<boolean> {
    return this.owned(roomId, [nodeId, "count", String(count)]);
  }

  /** The hosting node, when the call ends: deletes call:{roomId} if it still names nodeId. */
  async release(roomId: number, nodeId: string): Promise<boolean> {
    return this.owned(roomId, [nodeId, "release"]);
  }

  private async owned(roomId: number, args: string[]): Promise<boolean> {
    const reply = await this.redis.runScript(OWNED, [RedisKeyFactory.call(String(roomId))], args);
    return reply === 1;
  }
}
