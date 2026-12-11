import { expect, type APIRequestContext, type Page } from "@playwright/test";

// Runs against the real api (docker compose `api` on :9090). Every test makes its own accounts.
export const API_URL = process.env.API_URL ?? "http://localhost:9090/api/v1";
const PASSWORD = "correct-horse-9";

export interface Person {
  username: string;
  email: string;
  password: string;
}

export function newPerson(): Person {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  return { username: `e2e_${id}`, email: `e2e_${id}@example.com`, password: PASSWORD };
}

/** Signs up over the api; returns the access token, for setting things up without the UI. */
export async function createAccount(request: APIRequestContext, person: Person): Promise<string> {
  const response = await request.post(`${API_URL}/auth/signup`, { data: person });
  expect(response.status()).toBe(201);
  const body = (await response.json()) as { data: { access_token: string } };
  return body.data.access_token;
}

// exact: the show-password button's label also contains "password".
export const passwordField = (page: Page) => page.getByLabel("Password", { exact: true });

export async function logInWithForm(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await passwordField(page).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}
