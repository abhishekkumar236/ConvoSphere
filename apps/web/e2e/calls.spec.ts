import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoAxeViolations } from "./axe";
import { API_URL, createAccount, newPerson } from "./people";
import { noSidewaysScroll, openAs, waitUntilInRoom } from "./roomPages";

// Calls: needs the api, room-service, rabbitmq, redis and media-service (media-1 on :4443) running.
// Chrome's fake camera (a moving test pattern) and fake mic (a beep); permission prompts auto-accepted.
test.use({
  launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] },
});

const media = { permissions: ["camera", "microphone"] };

const tiles = (page: Page) => page.getByRole("list", { name: "People on the call" }).getByRole("listitem");
const tileOf = (page: Page, name: string) => tiles(page).filter({ hasText: name });
const callPanel = (page: Page) => page.getByRole("region", { name: "Call", exact: true });

/** The tile shows moving video: frames decoded, and playback moving on. */
async function expectLiveVideo(tile: Locator) {
  const video = tile.locator("video");
  await expect(video).toHaveCount(1);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 20_000 }).toBeGreaterThan(0);
  const before = await video.evaluate((v: HTMLVideoElement) => v.currentTime);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10_000 }).toBeGreaterThan(before);
}

test("two people on a call see each other, mute, stop video and leave", async ({ browser, request }, testInfo) => {
  test.setTimeout(120_000);
  const host = newPerson();
  const guest = newPerson();
  await createAccount(request, host);
  const guestToken = await createAccount(request, guest);

  // The host makes the room with the form: the room page is reached by an in-app navigation,
  // so the camera has to be allowed by the document it started on (/home).
  const hostPage = await openAs(browser, testInfo, host, media);
  await hostPage.getByRole("link", { name: "Create room" }).click();
  await hostPage.getByLabel("Title").fill(`Chat ${host.username}`);
  await hostPage.getByLabel("Description").fill("Where the call test talks to itself.");
  await hostPage.getByRole("button", { name: "Create room" }).click();
  await expect(hostPage).toHaveURL(/\/rooms\/\d+$/);
  const roomId = Number(new URL(hostPage.url()).pathname.split("/").at(-1));
  await waitUntilInRoom(hostPage);
  await expect(callPanel(hostPage)).toContainText("No call right now.");

  await hostPage.getByRole("button", { name: "Start a call" }).click();
  await expect(hostPage.getByRole("heading", { name: "On the call" })).toBeFocused({ timeout: 20_000 });
  await expectLiveVideo(tileOf(hostPage, `${host.username} (you)`));

  // The guest is a member already; the call shows as on before they join it.
  const joined = await request.post(`${API_URL}/rooms/${roomId}/join`, { headers: { Authorization: `Bearer ${guestToken}` } });
  expect(joined.ok()).toBe(true);
  const guestPage = await openAs(browser, testInfo, guest, media);
  await guestPage.goto(`/rooms/${roomId}`);
  await waitUntilInRoom(guestPage);
  await expect(callPanel(guestPage)).toContainText("1 person on the call");
  await guestPage.getByRole("button", { name: "Join call" }).click();

  // Each sees the other's camera moving; both hear a mic (no "microphone off").
  await expectLiveVideo(tileOf(hostPage, guest.username));
  await expectLiveVideo(tileOf(guestPage, host.username));
  await expect(tileOf(guestPage, host.username)).not.toContainText("microphone off");
  await expect(tileOf(hostPage, guest.username)).not.toContainText("microphone off");
  await expect(callPanel(hostPage)).toContainText("2 people on the call");
  await expect(tiles(hostPage)).toHaveCount(2);

  await expectNoAxeViolations(hostPage);
  await noSidewaysScroll(hostPage);

  // The host mutes and stops their video: the guest sees both.
  await hostPage.getByRole("button", { name: "Mute" }).click();
  await expect(hostPage.getByRole("button", { name: "Unmute" })).toBeVisible();
  await expect(tileOf(guestPage, host.username)).toContainText("microphone off");
  await hostPage.getByRole("button", { name: "Stop video" }).click();
  await expect(tileOf(guestPage, host.username).locator("video")).toHaveCount(0);
  await expect(tileOf(hostPage, `${host.username} (you)`).locator("video")).toHaveCount(0);

  // And turns them back on.
  await hostPage.getByRole("button", { name: "Unmute" }).click();
  await expect(tileOf(guestPage, host.username)).not.toContainText("microphone off");
  await hostPage.getByRole("button", { name: "Start video" }).click();
  await expectLiveVideo(tileOf(guestPage, host.username));

  // The guest leaves: focus returns to the way back in; the host sees them go.
  await guestPage.getByRole("button", { name: "Leave call" }).click();
  await expect(guestPage.getByRole("button", { name: "Join call" })).toBeFocused();
  await expect(tileOf(hostPage, guest.username)).toHaveCount(0);
  await expect(callPanel(hostPage)).toContainText("1 person on the call");

  await hostPage.context().close();
  await guestPage.context().close();
});
