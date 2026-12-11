import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeViolations } from "./axe";
import { createAccount, logInWithForm, newPerson, passwordField, type Person } from "./people";

// Inside <main>: Next's route announcer is also a role=alert, outside it.
const formAlert = (page: Page) => page.getByRole("main").getByRole("alert");

async function signUpWithForm(page: Page, person: Person) {
  await page.goto("/signup");
  await page.getByLabel("Username").fill(person.username);
  await page.getByLabel("Email").fill(person.email);
  await passwordField(page).fill(person.password);
  await page.getByRole("button", { name: "Create account" }).click();
}

test("home without a session sends you to log in", async ({ page }) => {
  await page.goto("/home");
  await expect(page).toHaveURL("/login");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Welcome back.");
});

test("sign up lands on home with an httpOnly session cookie; log out ends it", async ({ page, context }) => {
  const person = newPerson();
  await signUpWithForm(page, person);

  await expect(page).toHaveURL("/home");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Rooms");
  await expect(page.getByText(`Signed in as ${person.email}`)).toBeVisible();
  // A long email has no spaces to break at; on a phone it must wrap, not widen the page.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  const session = (await context.cookies()).find((cookie) => cookie.name === "session");
  expect(session).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/" });
  expect(session?.expires).toBeGreaterThan(Date.now() / 1000);
  // Not readable from the page's JavaScript.
  expect(await page.evaluate(() => document.cookie)).not.toContain("session=");

  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");
  expect((await context.cookies()).some((cookie) => cookie.name === "session")).toBe(false);

  await page.goto("/home");
  await expect(page).toHaveURL("/login");
});

test("sign-up problems show next to their fields, keep what was typed, and take focus", async ({ page }) => {
  await page.goto("/signup");
  await page.getByLabel("Username").fill("someone");
  await page.getByLabel("Email").fill("not-an-email");
  await passwordField(page).fill("short");
  await page.getByRole("button", { name: "Create account" }).click();

  const email = page.getByLabel("Email");
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(email).toHaveAccessibleDescription("Invalid email address");
  // The error replaces the "At least 8 characters." hint rather than repeating it.
  await expect(passwordField(page)).toHaveAccessibleDescription("Minimum password length is 8 characters");
  await expect(email).toBeFocused();
  await expect(email).toHaveValue("not-an-email");
  await expect(page.getByLabel("Username")).toHaveValue("someone");
  await expect(page).toHaveURL("/signup");
});

test("signing up with an email that already has an account says so", async ({ page, request }) => {
  const person = newPerson();
  await createAccount(request, person);

  await signUpWithForm(page, { ...person, username: `${person.username}_2` });
  const alert = formAlert(page);
  await expect(alert).toHaveText("That email or username already has an account. Log in, or pick another.");
  await expect(alert).toBeFocused();
});

test("a wrong password says so and keeps the email; the right one logs in", async ({ page, request }) => {
  const person = newPerson();
  await createAccount(request, person);

  await logInWithForm(page, person.email, "wrong-password-1");
  await expect(formAlert(page)).toHaveText("Email or password is wrong.");
  await expect(page.getByLabel("Email")).toHaveValue(person.email);
  await expect(passwordField(page)).toHaveValue("");

  await passwordField(page).fill(person.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL("/home");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Rooms");
});

test("when logged in, the login and sign-up pages go to home", async ({ page, request }) => {
  const person = newPerson();
  await createAccount(request, person);
  await logInWithForm(page, person.email, person.password);
  await expect(page).toHaveURL("/home");

  await page.goto("/login");
  await expect(page).toHaveURL("/home");
  await page.goto("/signup");
  await expect(page).toHaveURL("/home");
});

test("a token the api refuses ends the session instead of looping", async ({ page, context, baseURL }) => {
  // Well formed and not expired, but signed with the wrong key: only the api can tell.
  const payload = Buffer.from(JSON.stringify({ id: 1, email: "x@example.com", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
  await context.addCookies([{ name: "session", value: `eyJhbGciOiJIUzI1NiJ9.${payload}.forged`, url: baseURL ?? "" }]);

  await page.goto("/home");
  await expect(page).toHaveURL("/login?session=expired");
  await expect(page.getByRole("status")).toHaveText("Your session ended. Log in again to continue.");
  expect((await context.cookies()).some((cookie) => cookie.name === "session")).toBe(false);
});

test("the show-password button reveals and hides the password", async ({ page }) => {
  await page.goto("/login");
  const toggle = page.getByRole("button", { name: "Show password" });
  await passwordField(page).fill("secret-123");

  await expect(passwordField(page)).toHaveAttribute("type", "password");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(passwordField(page)).toHaveAttribute("type", "text");
  await toggle.click();
  await expect(passwordField(page)).toHaveAttribute("type", "password");
});

test("no accessibility violations on log in, sign up (with errors) and home, dark and light", async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });

  await page.goto("/login");
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await expectNoAxeViolations(page);

  await page.goto("/signup");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByLabel("Username")).toHaveAttribute("aria-invalid", "true");
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expectNoAxeViolations(page);

  const person = newPerson();
  await createAccount(request, person);
  await logInWithForm(page, person.email, "wrong-password-1");
  await expect(formAlert(page)).toBeVisible();
  await expectNoAxeViolations(page);

  await passwordField(page).fill(person.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL("/home");
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await expectNoAxeViolations(page);
});
