import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  use: { baseURL: "http://localhost:8799", trace: "off" },
  webServer: { command: "pnpm exec tsx e2e/server.ts", url: "http://localhost:8799/api/v1/health", reuseExistingServer: false, timeout: 30000 },
});
