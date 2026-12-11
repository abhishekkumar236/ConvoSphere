import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeViolations } from "./axe";

const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme);
const auroraAnimation = (page: Page) =>
  page.getByTestId("aurora").evaluate((el) => getComputedStyle(el, "::before").animationName);

test("landing page explains the product and links to sign up and log in", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("ConvoSphere");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Every room, a little world of its own.");
  await expect(page.getByRole("link", { name: "Create your account" })).toHaveAttribute("href", "/signup");
  await expect(page.getByRole("main").getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
  await expect(page.getByRole("figure", { name: /four people in a video call/ })).toBeVisible();
  for (const title of ["Rooms", "Live chat", "Video calls"]) {
    await expect(page.getByRole("heading", { level: 3, name: title })).toBeVisible();
  }
});

test("dark by default; the light choice is kept and applied before the page is interactive", async ({ page }) => {
  await page.goto("/");
  expect(await theme(page)).toBe("dark");

  await page.getByRole("button", { name: "Switch to light theme" }).click();
  expect(await theme(page)).toBe("light");
  await expect(page.getByRole("button", { name: "Switch to dark theme" })).toBeVisible();

  // The head script sets the theme while the HTML is parsed, before React loads: no dark flash.
  await page.reload({ waitUntil: "domcontentloaded" });
  expect(await theme(page)).toBe("light");

  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await page.reload();
  expect(await theme(page)).toBe("dark");
});

test("the aurora moves, and stays still when the system asks for reduced motion", async ({ page }) => {
  await page.goto("/");
  expect(await auroraAnimation(page)).not.toBe("none");

  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await auroraAnimation(page)).toBe("none");
});

test("no accessibility violations in dark or light", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expectNoAxeViolations(page);

  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await expectNoAxeViolations(page);
});
