import { expect, type APIRequestContext, type Browser, type BrowserContextOptions, type Page, type TestInfo } from "@playwright/test";
import { API_URL, logInWithForm, type Person } from "./people";

// Shared by rooms.spec.ts and calls.spec.ts: rooms need the api, room-service and rabbitmq running.

export async function createRoomOverApi(request: APIRequestContext, token: string, title: string): Promise<number> {
  const response = await request.post(`${API_URL}/rooms`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { title, description: "Made by an end-to-end test." },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { data: { id: number } }).data.id;
}

/** A second person needs their own browser context; it doesn't inherit the project's settings. */
export async function openAs(
  browser: Browser,
  testInfo: TestInfo,
  person: Person,
  options: BrowserContextOptions = {},
): Promise<Page> {
  const { baseURL, viewport, isMobile, hasTouch } = testInfo.project.use;
  const context = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    ...(viewport ? { viewport } : {}),
    ...(isMobile === undefined ? {} : { isMobile }),
    ...(hasTouch === undefined ? {} : { hasTouch }),
    ...options,
  });
  const page = await context.newPage();
  await logInWithForm(page, person.email, person.password);
  await expect(page).toHaveURL("/home");
  return page;
}

/** In the room: the chat is shown once enter-room has answered. */
export async function waitUntilInRoom(page: Page) {
  // exact: room titles in these tests start with "Chat ...".
  await expect(page.getByRole("heading", { name: "Chat", exact: true })).toBeVisible({ timeout: 15_000 });
}

export async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}
