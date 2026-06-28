import { defineConfig } from "vite";
import path from "node:path";
import { fileURLToPath } from "node:url";

// e2e 专用 Vite 配置：把客户端代理指向**本次 e2e 启动的离线服务端**（而非默认 3100，
// 后者可能被旧版/无 Phase 1 路由的服务端占用）。仅用于 Playwright 实跑，不影响常规 dev。
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER = process.env.WX_E2E_SERVER || "http://localhost:3110";
const WS_SERVER = SERVER.replace(/^http/, "ws");

export default defineConfig({
  root: path.resolve(__dirname, "../client"),
  resolve: {
    alias: {
      "@server-types": path.resolve(__dirname, "../server/src/types"),
    },
  },
  server: {
    port: Number(process.env.WX_E2E_CLIENT_PORT || 3201),
    strictPort: true,
    proxy: {
      "/api": SERVER,
      "/assets": SERVER,
      "/ws": { target: WS_SERVER, ws: true },
    },
  },
  esbuild: {
    jsx: "automatic",
    jsxImportSource: "react",
  },
});
