"use server";

import { z } from "zod";
import { redirectIfSessionRefused, requireSession } from "@/features/auth/currentAccount";
import { apiClient } from "@/lib/ApiClient";
import { serverEnv } from "@/lib/env";
import type { RealtimeLogin } from "./RealtimeClient";

const HandshakeSchema = z.object({
  clientId: z.string().regex(/^user-[1-9]\d*$/),
  mqttUsername: z.string().min(1),
  mqttPassword: z.string().min(1),
});

/**
 * The browser's login for RabbitMQ (POST /users/handshake with the cookie's token). The access
 * token stays on the server; mqttPassword only works for MQTT commands and expires.
 * Also what room-service needs before enter-room (it writes user:{id} in Redis).
 */
export async function getRealtimeLogin(): Promise<RealtimeLogin> {
  const session = await requireSession();
  try {
    const login = await apiClient().request("/users/handshake", { method: "POST", token: session.token, body: {}, schema: HandshakeSchema });
    return { url: serverEnv().MQTT_WS_URL, clientId: login.clientId, username: login.mqttUsername, password: login.mqttPassword };
  } catch (error) {
    throw redirectIfSessionRefused(error);
  }
}
