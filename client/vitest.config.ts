import { defineConfig } from "vitest/config";
import path from "node:path";

// Client-only component test config (jsdom). Kept separate from the root
// vitest.config.ts (node env, test/**) so neither suite affects the other.
export default defineConfig({
  resolve: {
    alias: {
      "@server-types": path.resolve(__dirname, "../server/src/types"),
    },
  },
  esbuild: { jsx: "automatic", jsxImportSource: "react" },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    css: false,
  },
});
