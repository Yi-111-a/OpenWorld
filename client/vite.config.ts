import { defineConfig } from "vite";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@server-types": path.resolve(__dirname, "../server/src/types"),
    },
  },
  server: {
    port: 3200,
    proxy: {
      "/api": "http://localhost:3100",
      "/assets": {
        target: "http://localhost:3100",
        // Serve the redesign UI assets (client/public/assets/ui/**) locally from
        // Vite's public dir; everything else under /assets (world bundles) still
        // proxies to the backend. Dev-only; production is unaffected.
        bypass: (req) =>
          req.url?.startsWith("/assets/ui/") ? req.url : undefined,
      },
      "/ws": {
        target: "ws://localhost:3100",
        ws: true,
      },
    },
  },
  esbuild: {
    jsx: "automatic",
    jsxImportSource: "react",
  },
});
