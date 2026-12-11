import "server-only";
import { z } from "zod";
import type { FieldError } from "types";
import { serverEnv } from "./env";

/** Status given to an ApiError when the api sent no answer at all (down, or too slow). */
export const API_UNREACHABLE = 503;

/** An api answer that isn't a success: { status: 409, message: "...", details: [{ path, message }] }. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details: FieldError[] = [],
  ) {
    super(message);
    this.name = "ApiError";
  }
}

// The api's error body: { success: false, message, status, details? }.
const ErrorBodySchema = z.object({
  message: z.string(),
  details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});

interface RequestOptions<T> {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  /** The access token, sent as "Authorization: Bearer <token>". */
  token?: string;
  /** Checks `data` in the api's { success: true, data } answer. */
  schema: z.ZodType<T>;
}

/** Calls the api from Next's server. The browser never talks to the api directly. */
export class ApiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs = 8_000,
  ) {}

  async request<T>(path: string, { method = "GET", body, token, schema }: RequestOptions<T>): Promise<T> {
    let response: Response;
    let json: unknown;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
        cache: "no-store",
      });
      json = await response.json().catch(() => null);
    } catch {
      // A timeout (TimeoutError) or a network failure (TypeError).
      throw new ApiError(API_UNREACHABLE, "The api did not answer");
    }

    if (!response.ok) {
      const error = ErrorBodySchema.safeParse(json);
      throw error.success
        ? new ApiError(response.status, error.data.message, error.data.details)
        : new ApiError(response.status, `The api answered ${response.status}`);
    }

    const success = z.object({ data: schema }).safeParse(json);
    if (!success.success) {
      throw new ApiError(502, `Unexpected answer from ${method} ${path}`);
    }
    return success.data.data;
  }
}

let client: ApiClient | undefined;

export function apiClient(): ApiClient {
  client ??= new ApiClient(serverEnv().API_URL);
  return client;
}
