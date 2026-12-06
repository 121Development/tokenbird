import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite";

// Builds into the Worker's static assets folder.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "../worker/public",
    emptyOutDir: true,
    rollupOptions: { input: { main: resolve(__dirname, "index.html"), privacy: resolve(__dirname, "privacy.html"), terms: resolve(__dirname, "terms.html") } },
  },
  server: { proxy: { "/api": "http://localhost:8787", "/mcp": "http://localhost:8787", "/llms.txt": "http://localhost:8787" } },
});
