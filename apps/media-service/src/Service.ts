import { RedisClient } from "helpers";
import { config } from "./config/index.js";
import { Heartbeat } from "./node/Heartbeat.js";
import { WorkerPool } from "./workers/WorkerPool.js";

/**
 * One media node: mediasoup workers, and a heartbeat in Redis so call placement can find it.
 * Calls, routers and the signaling WebSocket come in later steps (docs/media-service-plan.md).
 * Nothing per packet touches Redis.
 */
export class Service {
  private readonly redis: RedisClient;
  private readonly workers: WorkerPool;
  private readonly heartbeat: Heartbeat;
  private shuttingDown = false;

  constructor() {
    this.redis = RedisClient.initialize(config.REDIS_URL);
    this.workers = new WorkerPool(
      {
        count: config.MEDIA_WORKER_COUNT,
        portBase: config.MEDIA_RTC_PORT_BASE,
        announcedAddress: config.MEDIA_ANNOUNCED_ADDRESS,
      },
      (error) => {
        console.error("[WORKERS] Giving up, stopping the node:", error.message);
        void this.deinit(1);
      }
    );
    this.heartbeat = new Heartbeat(this.redis, config.MEDIA_NODE_ID, config.MEDIA_PUBLIC_URL, () => ({
      workers: this.workers.aliveCount,
      calls: 0,
      consumers: 0,
      draining: this.shuttingDown,
    }));

    this.registerListeners();
    this.registerShutdownHandlers();
  }

  public async init(): Promise<void> {
    console.info(`[SERVICE] Starting ${config.MEDIA_NODE_ID}...`);

    // Redis fails fast (no offline queue), so wait for it before the first heartbeat.
    await this.redis.ready();
    await this.workers.start();
    this.heartbeat.start();

    console.info(
      `[SERVICE] ${config.MEDIA_NODE_ID} ready: ${this.workers.aliveCount} workers on ports ` +
        `${this.workers.ports.join(", ")}, media to ${config.MEDIA_ANNOUNCED_ADDRESS}`
    );
  }

  private registerListeners(): void {
    this.redis.on("ready", () => console.info("[REDIS] Ready"));
    this.redis.on("error", (error: Error) => console.error("[REDIS] Error:", error.message));
  }

  private registerShutdownHandlers(): void {
    process.once("SIGINT", () => void this.deinit(0));
    process.once("SIGTERM", () => void this.deinit(0));
  }

  /**
   * Leaves Redis first (placement stops choosing this node at once), then stops the workers.
   * exitCode 1 = stopped because of a failure, so Docker restarts it.
   */
  public async deinit(exitCode: number): Promise<void> {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    console.info("[SERVICE] Shutting down...");

    await this.heartbeat.stop();
    this.workers.close();
    try {
      await this.redis.disconnect();
    } catch (error) {
      console.error("[SERVICE] Redis disconnect failed:", (error as Error).message);
    }
    console.info("[SERVICE] Shutdown completed");
    process.exitCode = exitCode;
  }
}
