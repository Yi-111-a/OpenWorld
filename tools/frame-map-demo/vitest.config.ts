import { defineConfig } from "vitest/config";

// 纯几何逻辑用 node 环境；涉及 canvas 的渲染测试用 jsdom + node-canvas 兜底时另配。
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
