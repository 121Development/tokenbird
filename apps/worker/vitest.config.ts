import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
export default defineConfig({
  resolve: { alias: { "cloudflare:workers": fileURLToPath(new URL("./test/cloudflare-workers-stub.ts", import.meta.url)) } },
  test: { include: ["test/**/*.test.ts"], testTimeout: 20000, server: { deps: { inline: [/agents/] } } },
});
