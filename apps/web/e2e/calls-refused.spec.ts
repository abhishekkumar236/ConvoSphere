import { expect, test } from "@playwright/test";
import { createAccount, newPerson } from "./people";
import { openAs, waitUntilInRoom } from "./roomPages";

// Its own file: calls.spec.ts auto-accepts the permission prompt for every page it opens, and
// launch flags apply to a whole file. Here Chrome has fake devices but nobody says yes.
test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream"] } });

test("a refused camera and mic: the reason, and the way back in", async ({ browser, request }, testInfo) => {
  const host = newPerson();
  await createAccount(request, host);
  const page = await openAs(browser, testInfo, host);
  await page.getByRole("link", { name: "Create room" }).click();
  await page.getByLabel("Title").fill(`Chat ${host.username}`);
  await page.getByLabel("Description").fill("Nobody allowed the camera.");
  await page.getByRole("button", { name: "Create room" }).click();
  await waitUntilInRoom(page);

  await page.getByRole("button", { name: "Start a call" }).click();
  const callPanel = page.getByRole("region", { name: "Call", exact: true });
  await expect(callPanel.getByRole("alert")).toHaveText(
    "ConvoSphere isn't allowed to use your camera or microphone. Allow them in your browser's site settings, then try again.",
  );
  // Nothing was started: no stage, no call, and the button works again.
  await expect(page.getByRole("heading", { name: "On the call" })).toHaveCount(0);
  await expect(callPanel).toContainText("No call right now.");
  await expect(page.getByRole("button", { name: "Start a call" })).toBeEnabled();

  await page.context().close();
});
