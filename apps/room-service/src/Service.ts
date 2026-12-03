import { hostname } from "node:os";
import { AmqpClientWrapper, CallPlacement, CallTicketService, MqttTokenService, RedisClient } from "helpers";
import { config } from "./config/index.js";
import { EventFactory } from "./services/EventFactory.js";
import { JoinCall } from "./services/call/JoinCall.js";
import { EnterRoom } from "./services/room/EnterRoom.js";
import { ExitRoom } from "./services/room/ExitRoom.js";
import { ChatStore } from "./services/chat/ChatStore.js";
import { GetMessages } from "./services/chat/GetMessages.js";
import { SendMessage } from "./services/chat/SendMessage.js";
import { CommandGuard } from "./services/CommandGuard.js";
import { CommandProcessor } from "./messaging/CommandProcessor.js";
import { CommandReplies } from "./messaging/CommandReplies.js";
import { RoomBroadcasts } from "./messaging/RoomBroadcasts.js";
import {
  COMMANDS_PREFETCH,
  COMMANDS_QUEUE,
  MAX_ATTEMPTS,
  RETRY_EXCHANGE,
  roomServiceTopology,
} from "./messaging/topology.js";

/**
 * room-service talks to RabbitMQ over AMQP only. Commands come from the shared quorum queue
 * (each to exactly one instance); replies and broadcasts are published to amq.topic, which
 * delivers them to the apps' MQTT subscriptions. Redis holds what it reads (user:{id},
 * room:{id}), who is in each room (room:{id}:participants), the rooms' chat for 48 h
 * (room:{id}:messages) and which media node hosts each room's call (call:{roomId}). No Postgres.
 * See docs/room-service-plan.md and docs/media-service-plan.md.
 */
export class Service {
  private readonly amqp: AmqpClientWrapper;
  private readonly redis: RedisClient;
  private readonly processor: CommandProcessor;
  /** Which instance handled what, in logs and in the RabbitMQ management UI. */
  private readonly instanceId = `${config.SERVICE_NAME}-${hostname()}-${process.pid}`;
  private shuttingDown = false;

  constructor() {
    this.amqp = AmqpClientWrapper.initialize(config.AMQP_URL, {
      connectionName: this.instanceId,
    });

    this.redis = RedisClient.initialize(config.REDIS_URL);

    // Verifies session tokens (the api signs them); signs and verifies room tokens (enter-room).
    const tokens = new MqttTokenService(config.MQTT_TOKEN_SECRET, config.MQTT_TOKEN_EXPIRY);
    const guard = new CommandGuard(tokens);
    const publish = (exchange: string, routingKey: string, payload: object) =>
      this.amqp.publish(exchange, routingKey, payload);
    const replies = new CommandReplies(publish);
    const broadcasts = new RoomBroadcasts(publish);
    const chat = new ChatStore(this.redis);
    // Throws at start if the key isn't Ed25519 (the message never contains the key).
    const callTickets = CallTicketService.fromPrivateKey(config.CALL_TICKET_PRIVATE_KEY);
    const events = new EventFactory({
      "enter-room": new EnterRoom(this.redis, tokens, config.MQTT_TOKEN_EXPIRY, broadcasts),
      "exit-room": new ExitRoom(this.redis, broadcasts),
      "send-message": new SendMessage(chat, broadcasts),
      "get-messages": new GetMessages(chat),
      "join-call": new JoinCall(this.redis, new CallPlacement(this.redis), callTickets),
    });
    this.processor = new CommandProcessor(guard, replies, (command) => events.create(command));

    this.registerListeners();
    this.registerShutdownHandlers();
  }

  public async init(): Promise<void> {
    console.info(`[SERVICE] Starting ${this.instanceId}...`);

    // Redis fails fast (no offline queue), so commands are taken only once it's ready.
    await this.redis.ready();
    await this.amqp.connect();
    await this.amqp.declare(roomServiceTopology);
    await this.amqp.consume(COMMANDS_QUEUE, this.processor.process, {
      prefetch: COMMANDS_PREFETCH,
      retry: { exchange: RETRY_EXCHANGE, maxAttempts: MAX_ATTEMPTS },
    });

    console.info(`[AMQP] Consuming ${COMMANDS_QUEUE} (prefetch ${COMMANDS_PREFETCH}, ${MAX_ATTEMPTS} attempts)`);
  }

  private registerListeners(): void {
    this.amqp.on("connect", () => console.info("[AMQP] Connected"));
    this.amqp.on("disconnect", (error: Error) => console.warn("[AMQP] Disconnected:", error.message));
    this.amqp.on("reconnect", ({ attempt, delay }: { attempt: number; delay: number }) =>
      console.info(`[AMQP] Reconnect attempt ${attempt} in ${delay}ms`)
    );
    this.amqp.on("error", (error: Error) => console.error("[AMQP] Error:", error.message));
    this.redis.on("ready", () => console.info("[REDIS] Ready"));
    this.redis.on("error", (error: Error) => console.error("[REDIS] Error:", error.message));
    // One line per failed delivery: where it goes next. Never the body (it carries tokens).
    this.amqp.on(
      "handler-failed",
      ({ message, outcome }: { message: { routingKey: string; attempt: number }; outcome: string }) =>
        console.warn(`[AMQP] ${message.routingKey} attempt ${message.attempt} failed → ${outcome}`)
    );
  }

  private registerShutdownHandlers(): void {
    process.once("SIGINT", () => void this.deinit());
    process.once("SIGTERM", () => void this.deinit());
  }

  /** Stops taking commands, lets the ones in progress finish and ack, then disconnects. */
  public async deinit(): Promise<void> {
    if (this.shuttingDown) return;

    this.shuttingDown = true;

    console.info("[SERVICE] Shutting down...");

    try {
      // AMQP first: in-flight commands finish (they may still need Redis), then Redis closes.
      await this.amqp.disconnect();
      await this.redis.disconnect();
      console.info("[SERVICE] Shutdown completed");
    } catch (error) {
      console.error("[SERVICE] Shutdown failed:", error);
      process.exitCode = 1;
    }
  }
}
