import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

const dir = import.meta.dirname;
import { defineConfig } from "vite";

// Builds into the Worker's static assets folder.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "../worker/public",
    emptyOutDir: true,
    rollupOptions: { input: { main: resolve(dir, "index.html"), privacy: resolve(dir, "privacy.html"), terms: resolve(dir, "terms.html") } },
  },
  server: { proxy: { "/api": "http://localhost:8787", "/mcp": "http://localhost:8787", "/llms.txt": "http://localhost:8787" } },
});
