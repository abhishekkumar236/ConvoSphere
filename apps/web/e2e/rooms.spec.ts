import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeViolations } from "./axe";
import { API_URL, createAccount, logInWithForm, newPerson } from "./people";
import { createRoomOverApi, noSidewaysScroll, openAs, waitUntilInRoom } from "./roomPages";

// Rooms over REST, presence and chat over MQTT: needs the api, room-service and rabbitmq running.

const chatLog = (page: Page) => page.getByRole("log", { name: "Chat messages" });
const peopleList = (page: Page) => page.getByRole("region", { name: /In the room/ });
const composer = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });

test("a room page without a session sends you to log in", async ({ page }) => {
  await page.goto("/rooms/1");
  await expect(page).toHaveURL("/login");
});

test("create a room, find it in the list, edit it, delete it", async ({ page, request }) => {
  const host = newPerson();
  const token = await createAccount(request, host);
  await logInWithForm(page, host.email, host.password);
  await expect(page).toHaveURL("/home");

  const title = `Room ${host.username}`;
  await page.getByRole("link", { name: "Create room" }).click();
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Description").fill("Where the e2e test talks to itself.");
  await page.getByRole("button", { name: "Create room" }).click();

  await expect(page).toHaveURL(/\/rooms\/\d+$/);
  const roomId = Number(new URL(page.url()).pathname.split("/").at(-1));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
  await waitUntilInRoom(page);
  await expect(peopleList(page)).toContainText(`${host.username} (you)`);
  await expect(peopleList(page)).toContainText("Host");
  await expect(chatLog(page)).toContainText("No messages yet");
  await expectNoAxeViolations(page);
  await noSidewaysScroll(page);

  // The api lists rooms oldest first: a new room is on the last page.
  const list = await request.get(`${API_URL}/rooms?page=1&pageSize=12`, { headers: { Authorization: `Bearer ${token}` } });
  const { totalPages } = ((await list.json()) as { data: { meta: { totalPages: number } } }).data.meta;
  await page.goto(`/home?page=${totalPages}`);
  await page.getByRole("link", { name: new RegExp(title) }).click();
  await expect(page).toHaveURL(`/rooms/${roomId}`);

  await page.getByRole("link", { name: "Edit" }).click();
  await page.getByLabel("Title").fill(`${title} renamed`);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(`/rooms/${roomId}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${title} renamed`);

  await page.getByRole("button", { name: "Delete room" }).click();
  await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.getByRole("button", { name: "Delete for everyone" }).click();
  await expect(page).toHaveURL("/home");

  const gone = await request.get(`${API_URL}/rooms/${roomId}`, { headers: { Authorization: `Bearer ${token}` } });
  expect(gone.status()).toBe(404);
  await page.goto(`/rooms/${roomId}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This room doesn't exist");
});

test("two people: join, see each other, chat live, leave", async ({ browser, request }, testInfo) => {
  const host = newPerson();
  const guest = newPerson();
  const hostToken = await createAccount(request, host);
  await createAccount(request, guest);
  const roomId = await createRoomOverApi(request, hostToken, `Chat ${host.username}`);

  const hostPage = await openAs(browser, testInfo, host);
  await hostPage.goto(`/rooms/${roomId}`);
  await waitUntilInRoom(hostPage);

  const guestPage = await openAs(browser, testInfo, guest);
  await guestPage.goto(`/rooms/${roomId}`);
  await expect(guestPage.getByRole("heading", { name: "Join to take part" })).toBeVisible({ timeout: 15_000 });
  await expectNoAxeViolations(guestPage);
  await guestPage.getByRole("button", { name: "Join room" }).click();
  await waitUntilInRoom(guestPage);

  // Presence, both ways.
  await expect(peopleList(hostPage)).toContainText(guest.username);
  await expect(peopleList(guestPage)).toContainText(host.username);
  await expect(peopleList(guestPage)).toContainText(`${guest.username} (you)`);

  // The guest sends with the button; the host sees it live, with the guest's name.
  await composer(guestPage).fill("Hello from the guest");
  await guestPage.getByRole("button", { name: "Send" }).click();
  await expect(composer(guestPage)).toHaveValue("");
  await expect(chatLog(hostPage).getByRole("listitem").last()).toContainText(guest.username);
  await expect(chatLog(hostPage).getByRole("listitem").last()).toContainText("Hello from the guest");
  await expect(chatLog(guestPage).getByRole("listitem").last()).toContainText("You");

  // The host answers with the keyboard: Shift+Enter is a new line, Enter sends.
  await composer(hostPage).fill("First line");
  await composer(hostPage).press("Shift+Enter");
  await composer(hostPage).pressSequentially("second line");
  await composer(hostPage).press("Enter");
  const answer = chatLog(guestPage).getByRole("listitem").last();
  await expect(answer).toContainText("First line");
  await expect(answer).toContainText("second line");
  await expect(answer).toContainText(host.username);

  await expectNoAxeViolations(hostPage);
  await noSidewaysScroll(hostPage);

  // The guest leaves; the host sees them go.
  await guestPage.getByRole("button", { name: "Leave room" }).click();
  await guestPage.getByRole("button", { name: "Leave room" }).click();
  await expect(guestPage).toHaveURL("/home");
  await expect(peopleList(hostPage)).not.toContainText(guest.username);

  await hostPage.context().close();
  await guestPage.context().close();
});

test("older messages load on demand, without losing your place", async ({ page, request }) => {
  test.setTimeout(90_000);
  const host = newPerson();
  const token = await createAccount(request, host);
  const roomId = await createRoomOverApi(request, token, `History ${host.username}`);
  await logInWithForm(page, host.email, host.password);
  await expect(page).toHaveURL("/home");
  await page.goto(`/rooms/${roomId}`);
  await waitUntilInRoom(page);

  // One page is 50 messages; send 53.
  for (let n = 1; n <= 53; n++) {
    await composer(page).fill(`Message number ${n}`);
    await composer(page).press("Enter");
    await expect(composer(page)).toHaveValue("");
  }
  await expect(chatLog(page).getByRole("listitem")).toHaveCount(53);

  await page.reload();
  await waitUntilInRoom(page);
  const messages = chatLog(page).getByRole("listitem");
  await expect(messages).toHaveCount(50);
  await expect(messages.first()).toContainText("Message number 4");
  // Opened at the newest message.
  await expect(messages.last()).toBeInViewport();

  await page.getByRole("button", { name: "Load earlier messages" }).click();
  await expect(messages).toHaveCount(53);
  await expect(messages.first()).toContainText("Message number 1");
  await expect(page.getByRole("button", { name: "Load earlier messages" })).toHaveCount(0);
});
