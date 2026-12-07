import { z } from "zod";

export const ConfigSchema = z.object({
  ACCESS_TOKEN_SECRET: z.string().min(1, "ACCESS_TOKEN_SECRET is required"),
  ACCESS_TOKEN_EXPIRY: z.coerce
    .number()
    .int()
    .min(1, "ACCESS_TOKEN_EXPIRY is required"),
  MQTT_URL: z.string().min(1, "MQTT_URL is required"),
  MQTT_USERNAME: z.string().min(1, "MQTT_USERNAME is required"),
  MQTT_PASSWORD: z.string().min(1, "MQTT_PASSWORD is required"),
  SERVICE_NAME: z.string().min(1, "SERVICE_NAME is required"),
  // Env values are always strings: "3000" → 3000. stringbool reads "true"/"false" (also 1/0,
  // yes/no); z.coerce.boolean() would turn "false" into true.
  MQTT_RECONNECT_PERIOD: z.coerce.number().int().min(0),
  MQTT_CONNECTION_TIMEOUT: z.coerce.number().int().min(1),
  MQTT_CLEAN_SESSION: z.stringbool(),
  MQTT_CLIENT_ID: z.string().min(1, "MQTT_CLIENT_ID is required"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),
  // Signs the MQTT session and room tokens (api signs, room-service verifies: same value in
  // both). Separate from ACCESS_TOKEN_SECRET, so a leak of one doesn't expose the other.
  MQTT_TOKEN_SECRET: z.string().min(32, "MQTT_TOKEN_SECRET must be at least 32 characters"),
  // Seconds an MQTT session/room token stays valid: 3600 = 1 hour.
  MQTT_TOKEN_EXPIRY: z.coerce.number().int().min(1),
  // RabbitMQ over AMQP, for services that consume queues: amqp://user:password@host:5672
  AMQP_URL: z.string().regex(/^amqps?:\/\//, "AMQP_URL must start with amqp:// or amqps://"),
  // room-service signs call tickets (join-call) with this Ed25519 private key: base64 of the
  // PKCS#8 DER, one line. Media nodes check them with the public key. Checked to be Ed25519 at start.
  CALL_TICKET_PRIVATE_KEY: z.string().min(1, "CALL_TICKET_PRIVATE_KEY is required"),
  // Media nodes check call tickets with this Ed25519 public key: base64 of the SPKI DER, one line.
  // Not a secret. The pair of CALL_TICKET_PRIVATE_KEY.
  CALL_TICKET_PUBLIC_KEY: z.string().min(1, "CALL_TICKET_PUBLIC_KEY is required"),
  // media-service. This node's name in Redis (media:node:{id}) and in tickets: "media-1".
  MEDIA_NODE_ID: z.string().regex(/^[a-z0-9-]{1,40}$/, "MEDIA_NODE_ID must be lowercase letters, digits or -"),
  // mediasoup workers on this node: one per CPU core in production.
  MEDIA_WORKER_COUNT: z.coerce.number().int().min(1).max(64),
  // Worker i listens on MEDIA_RTC_PORT_BASE + i, UDP and TCP: 40000 → 40000, 40001, …
  MEDIA_RTC_PORT_BASE: z.coerce.number().int().min(1024).max(65000),
  // The address apps send media to: this machine's public IP (LAN IP or 127.0.0.1 locally).
  MEDIA_ANNOUNCED_ADDRESS: z.string().min(1, "MEDIA_ANNOUNCED_ADDRESS is required"),
  // Where apps open the signaling WebSocket for calls on this node: wss://node-1.media.example.com/ws
  MEDIA_PUBLIC_URL: z.string().regex(/^wss?:\/\//, "MEDIA_PUBLIC_URL must start with ws:// or wss://"),
  // The port the signaling WebSocket listens on inside the container (MEDIA_PUBLIC_URL reaches it).
  MEDIA_SIGNALING_PORT: z.coerce.number().int().min(1024).max(65535),
});

export const ApiConfigSchema = ConfigSchema.pick({
  ACCESS_TOKEN_EXPIRY: true,
  ACCESS_TOKEN_SECRET: true,
  SERVICE_NAME: true,
  REDIS_URL: true,
  MQTT_TOKEN_SECRET: true,
  MQTT_TOKEN_EXPIRY: true,
});

export type ApiConfig = z.infer<typeof ApiConfigSchema>;

// room-service talks to RabbitMQ over AMQP only: commands come from a queue, and replies are
// published to amq.topic, which delivers them to MQTT subscribers. MQTT_TOKEN_SECRET verifies
// session tokens and signs/verifies room tokens (enter-room); MQTT_TOKEN_EXPIRY = room token
// lifetime. REDIS_URL: membership checks (user:{id}.rooms), room data (room:{id}) and call
// placement (media:nodes, call:{roomId}). CALL_TICKET_PRIVATE_KEY signs call tickets.
export const RoomServiceConfigSchema = ConfigSchema.pick({
  SERVICE_NAME: true,
  MQTT_TOKEN_SECRET: true,
  MQTT_TOKEN_EXPIRY: true,
  AMQP_URL: true,
  REDIS_URL: true,
  CALL_TICKET_PRIVATE_KEY: true,
});

export type RoomServiceConfig = z.infer<typeof RoomServiceConfigSchema>;

// media-service: mediasoup workers and the node's heartbeat in Redis (docs/media-service-plan.md).
// The limits above keep the last worker's port valid: at most 65000 + 64 - 1 = 65063.
// AMQP_URL: call events (call-started, …) published to amq.topic rooms.{id}.events.
export const MediaServiceConfigSchema = ConfigSchema.pick({
  SERVICE_NAME: true,
  REDIS_URL: true,
  AMQP_URL: true,
  MEDIA_NODE_ID: true,
  MEDIA_WORKER_COUNT: true,
  MEDIA_RTC_PORT_BASE: true,
  MEDIA_ANNOUNCED_ADDRESS: true,
  MEDIA_PUBLIC_URL: true,
  MEDIA_SIGNALING_PORT: true,
  CALL_TICKET_PUBLIC_KEY: true,
});

export type MediaServiceConfig = z.infer<typeof MediaServiceConfigSchema>;
