import { hostname } from "node:os";
import { AmqpClientWrapper, CallPlacement, CallTicketService, RedisClient } from "helpers";
import { CallRegistry } from "./calls/CallRegistry.js";
import { config } from "./config/index.js";
import { CallEvents } from "./node/CallEvents.js";
import { Heartbeat } from "./node/Heartbeat.js";
import { MembershipCheck } from "./node/MembershipCheck.js";
import { SignalingServer } from "./signaling/SignalingServer.js";
import { UsedTickets } from "./signaling/UsedTickets.js";
import { WorkerPool } from "./workers/WorkerPool.js";

/**
 * One media node: mediasoup workers, the calls it hosts, the signaling WebSocket apps join them
 * through, and a heartbeat in Redis so call placement can find it (docs/media-service-plan.md).
 * Redis is touched once per join and leave and every 30 s per call, never per packet. RabbitMQ only
 * carries call events: a node starts and hosts calls without it.
 */
export class Service {
  private readonly redis: RedisClient;
  private readonly amqp: AmqpClientWrapper;
  private readonly events: CallEvents;
  private readonly membership: MembershipCheck;
  private readonly workers: WorkerPool;
  private readonly calls: CallRegistry;
  private readonly signaling: SignalingServer;
  private readonly heartbeat: Heartbeat;
  private shuttingDown = false;

  constructor() {
    this.redis = RedisClient.initialize(config.REDIS_URL);
    // Retries forever, in the background: calls don't need RabbitMQ, only their events do.
    this.amqp = AmqpClientWrapper.initialize(config.AMQP_URL, {
      connectionName: `${config.MEDIA_NODE_ID}-${hostname()}-${process.pid}`,
      startupRetries: Number.POSITIVE_INFINITY,
    });
    this.events = new CallEvents((exchange, routingKey, payload) => this.amqp.publish(exchange, routingKey, payload));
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
    this.calls = new CallRegistry(this.workers, new CallPlacement(this.redis), config.MEDIA_NODE_ID, this.events);
    this.membership = new MembershipCheck(this.redis, this.calls);
    // Throws at start if the key isn't Ed25519 (the message never contains the key).
    const tickets = CallTicketService.fromPublicKey(config.CALL_TICKET_PUBLIC_KEY);
    this.signaling = new SignalingServer(config.MEDIA_SIGNALING_PORT, {
      nodeId: config.MEDIA_NODE_ID,
      tickets,
      usedTickets: new UsedTickets(),
      redis: this.redis,
      calls: this.calls,
    });
    this.heartbeat = new Heartbeat(this.redis, config.MEDIA_NODE_ID, config.MEDIA_PUBLIC_URL, () => ({
      workers: this.workers.aliveCount,
      calls: this.calls.count,
      consumers: this.calls.consumerCount,
      draining: this.shuttingDown,
    }));

    this.registerListeners();
    this.registerShutdownHandlers();
  }

  public async init(): Promise<void> {
    console.info(`[SERVICE] Starting ${config.MEDIA_NODE_ID}...`);

    // Redis fails fast (no offline queue), so wait for it before the first heartbeat.
    await this.redis.ready();
    this.amqp.connect().catch((error: unknown) => console.error("[AMQP] Gave up connecting:", (error as Error).message));
    await this.workers.start();
    this.calls.start();
    this.membership.start();
    await this.signaling.start();
    this.heartbeat.start();

    console.info(
      `[SERVICE] ${config.MEDIA_NODE_ID} ready: ${this.workers.aliveCount} workers on ports ` +
        `${this.workers.ports.join(", ")}, media to ${config.MEDIA_ANNOUNCED_ADDRESS}, ` +
        `signaling on ${config.MEDIA_SIGNALING_PORT}`
    );
  }

  private registerListeners(): void {
    this.redis.on("ready", () => console.info("[REDIS] Ready"));
    this.redis.on("error", (error: Error) => console.error("[REDIS] Error:", error.message));
    this.amqp.on("connect", () => console.info("[AMQP] Connected"));
    this.amqp.on("disconnect", (error: Error) => console.warn("[AMQP] Disconnected:", error.message));
    this.amqp.on("error", (error: Error) => console.error("[AMQP] Error:", error.message));
  }

  private registerShutdownHandlers(): void {
    process.once("SIGINT", () => void this.deinit(0));
    process.once("SIGTERM", () => void this.deinit(0));
  }

  /**
   * 1. ends every call: apps get node-stopping, then their sockets close; claims start releasing
   * 2. leaves Redis (placement stops choosing this node)
   * 3. stops listening
   * 4. waits for the claims to be released and the call-ended events to be sent, stops the workers
   * exitCode 1 = stopped because of a failure, so Docker restarts it.
   */
  public async deinit(exitCode: number): Promise<void> {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    console.info("[SERVICE] Shutting down...");

    // Step 1 must happen before the first await. mediasoup registers its own SIGTERM/SIGINT
    // listener (after ours, so it runs right after this returns to the event loop) that closes
    // every worker; calls still open then would end as call-failed instead of node-stopping.
    const callsClosed = this.calls.closeAll();
    this.membership.stop();
    await this.heartbeat.stop();
    try {
      await this.signaling.stop();
    } catch (error) {
      console.error("[SERVICE] Signaling stop failed:", (error as Error).message);
    }
    await callsClosed;
    this.workers.close();
    await this.events.flush();
    try {
      await this.amqp.disconnect();
    } catch (error) {
      console.error("[SERVICE] AMQP disconnect failed:", (error as Error).message);
    }
    try {
      await this.redis.disconnect();
    } catch (error) {
      console.error("[SERVICE] Redis disconnect failed:", (error as Error).message);
    }
    console.info("[SERVICE] Shutdown completed");
    process.exitCode = exitCode;
  }
}
