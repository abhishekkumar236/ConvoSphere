import "server-only";
import { z } from "zod";

const ServerEnvSchema = z.object({
  /** e.g. http://localhost:9090/api/v1 (in Docker: http://api:9090/api/v1). No trailing slash. */
  API_URL: z.url().transform((url) => url.replace(/\/+$/, "")),
  /** RabbitMQ's MQTT-over-WebSocket endpoint, as the browser reaches it: ws://localhost:15675/ws. */
  MQTT_WS_URL: z.url({ protocol: /^wss?$/ }),
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

let cached: ServerEnv | undefined;

/** Read on first use, not at import, so `next build` doesn't need the runtime env. */
export function serverEnv(): ServerEnv {
  cached ??= ServerEnvSchema.parse(process.env);
  return cached;
}
