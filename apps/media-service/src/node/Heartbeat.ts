import type { RedisClient } from "helpers";
import { RedisKeyFactory, type MediaNode } from "types";

/** KEYS: media:node:{id}, media:nodes. ARGV: node JSON, ttl seconds, id. */
const BEAT = `
  redis.call("SET", KEYS[1], ARGV[1], "EX", ARGV[2])
  redis.call("SADD", KEYS[2], ARGV[3])
`;

/** KEYS: media:node:{id}, media:nodes. ARGV: id. */
const LEAVE = `
  redis.call("DEL", KEYS[1])
  redis.call("SREM", KEYS[2], ARGV[1])
`;

/** What the node reports about itself on each beat. */
export type NodeLoad = Pick<MediaNode, "workers" | "calls" | "consumers" | "draining">;

/**
 * Writes media:node:{id} ("I'm alive, this busy") every 5 s with a 15 s expiry, and adds the
 * id to media:nodes (the list placement reads): a node that stops beating (crash, lost network)
 * disappears from Redis on its own within 15 s, and call placement stops choosing it (and
 * drops it from media:nodes). stop() removes both at once.
 * A failed write is logged once when the failures start and once when they end, not every 5 s.
 */
export class Heartbeat {
  static readonly INTERVAL_MS = 5_000;
  static readonly TTL_SECONDS = 15;

  private readonly redis: RedisClient;
  private readonly nodeId: string;
  private readonly url: string;
  private readonly load: () => NodeLoad;
  private timer: NodeJS.Timeout | null = null;
  private failing = false;

  constructor(redis: RedisClient, nodeId: string, url: string, load: () => NodeLoad) {
    this.redis = redis;
    this.nodeId = nodeId;
    this.url = url;
    this.load = load;
  }

  start(): void {
    void this.beat();
    this.timer = setInterval(() => void this.beat(), Heartbeat.INTERVAL_MS);
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    try {
      await this.redis.runScript(LEAVE, this.keys(), [this.nodeId]);
    } catch (error) {
      // The key still expires on its own within TTL_SECONDS.
      console.error("[HEARTBEAT] Could not delete the heartbeat on stop:", (error as Error).message);
    }
  }

  private async beat(): Promise<void> {
    const node: MediaNode = {
      id: this.nodeId,
      url: this.url,
      ...this.load(),
      updatedAt: new Date().toISOString(),
    };
    try {
      await this.redis.runScript(BEAT, this.keys(), [
        JSON.stringify(node),
        String(Heartbeat.TTL_SECONDS),
        this.nodeId,
      ]);
      if (this.failing) console.info("[HEARTBEAT] Writing again");
      this.failing = false;
    } catch (error) {
      if (!this.failing) console.error("[HEARTBEAT] Write failed, retrying every 5 s:", (error as Error).message);
      this.failing = true;
    }
  }

  private keys(): string[] {
    return [RedisKeyFactory.mediaNode(this.nodeId), RedisKeyFactory.mediaNodes()];
  }
}
