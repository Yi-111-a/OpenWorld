import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// 独立、纯前端的地图扩展 Demo。与 WorldX 生产客户端完全隔离（自有 package.json / 端口）。
export default defineConfig({
  plugins: [react()],
  server: { port: 5310, strictPort: false },
  build: { outDir: "dist" },
});
