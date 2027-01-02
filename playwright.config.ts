import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:14639";

export default defineConfig({
  testDir: "./e2e",
  outputDir: "output/playwright/tests",
  workers: 2,
  fullyParallel: true,
  reporter: "list",
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    locale: "ja-JP",
    viewport: { width: 1040, height: 700 },
    trace: "retain-on-failure",
  },
  webServer: {
    command: "vite preview --host 127.0.0.1 --port 14639 --strictPort",
    url: baseURL,
  },
});
