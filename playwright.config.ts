import { defineConfig, devices } from "@playwright/test";

// Phase 1 客户端 e2e（WX-MOVE-REQ-002 / 006）。
// 红线：e2e env 门控、不进离线 CI。需要一个已生成、可玩的世界 + 浏览器。
// 运行前置：
//   1) npm i -D @playwright/test && npx playwright install chromium
//   2) 准备一个完整世界（含 map/06-final.tmj + 背景 + 角色精灵），用 WORLD_DIR 指向它起服
//   3) 起服 + 起客户端（如 npm run dev），设 WX_E2E_BASE_URL 指向客户端地址
//   4) WX_E2E=1 npx playwright test
// 截图证据写入 evidence/phase-1/playwright/。
const BASE_URL = process.env.WX_E2E_BASE_URL || "http://localhost:5173";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  retries: 0,
  // 串行执行：所有用例共享同一台服务端 + 同一世界，且接管为单例（MVP 同一时刻一个被控角色），
  // 并行 worker 会相互抢夺控制状态导致 flaky。
  workers: 1,
  fullyParallel: false,
  use: {
    baseURL: BASE_URL,
    headless: true,
    screenshot: "on",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  outputDir: "evidence/phase-1/playwright/output",
});
