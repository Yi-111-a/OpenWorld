import { defineConfig } from "vitest/config";

// WorldX Harness 测试栈（Phase 0 / WX-HARNESS-REQ-002）。
// 说明：
//  - 多个测试会切换 process.cwd()（为让 server 的 config-loader 找到 server/configs）、
//    stub 全局 Date.now/Math.random、并共享 better-sqlite3 单例 DB。
//    因此禁用并行、单 fork、单线程，避免互相污染。
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    pool: "forks",
    fileParallelism: false,
    maxWorkers: 1,
    minWorkers: 1,
  },
});
