import "server-only";
import { z } from "zod";
import type { CreateUser, UserLogin } from "types";
import { apiClient, type ApiClient } from "@/lib/ApiClient";

// Only the fields the web app shows. The api also sends created_at / updated_at.
const AccountSchema = z.object({
  id: z.number().int().positive(),
  username: z.string(),
  email: z.string(),
});

const AuthAnswerSchema = z.object({
  user: AccountSchema,
  access_token: z.string().min(1),
});

export type Account = z.infer<typeof AccountSchema>;
export type AuthAnswer = z.infer<typeof AuthAnswerSchema>;

/** The api's account endpoints. Errors arrive as ApiError (see ApiClient). */
export class AuthApi {
  constructor(private readonly api: ApiClient) {}

  signUp(data: CreateUser): Promise<AuthAnswer> {
    return this.api.request("/auth/signup", { method: "POST", body: data, schema: AuthAnswerSchema });
  }

  logIn(data: UserLogin): Promise<AuthAnswer> {
    return this.api.request("/auth/login", { method: "POST", body: data, schema: AuthAnswerSchema });
  }

  /** The logged-in person's own account. Someone else's id → 404 from the api. */
  account(id: number, token: string): Promise<Account> {
    return this.api.request(`/users/${id}`, { token, schema: AccountSchema });
  }
}

export function authApi(): AuthApi {
  return new AuthApi(apiClient());
}
