import { defineConfig } from "@playwright/test";

const baseURL = process.env.WEB_URL ?? "http://localhost:3001";

export default defineConfig({
  testDir: "e2e",
  // Flows create accounts against the shared api; one at a time keeps failures readable.
  workers: 1,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    // The installed Chrome, so no browser download.
    channel: "chrome",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
    { name: "phone", use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
  // Starts the dev server unless one is already running (or WEB_URL points elsewhere, e.g. Docker).
  ...(process.env.WEB_URL ? {} : { webServer: { command: "npm run dev", url: baseURL, reuseExistingServer: true } }),
});
