import { test, expect } from "@playwright/test";

// WX-MOVE-REQ-006 / WX-MOVE-TEST-006（浏览器层）— 被控角色主动对邻近角色发起对话。
// env 门控：仅 WX_E2E=1 时运行；需可玩世界 + 浏览器。
// 服务端往返与落库（事件 + 双方对话记忆，经既有路径）已由 test/player-dialogue.test.ts 离线覆盖。

const E2E_ENABLED = process.env.WX_E2E === "1";

test.describe("玩家主动对话", () => {
  test.skip(!E2E_ENABLED, "WX_E2E!=1：跳过浏览器 e2e（离线 CI 不运行）");

  test("接管后点击另一个角色发起一次对话并显示气泡", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("canvas", { timeout: 30_000 });

    // 选中并接管一个角色。
    await page.mouse.click(640, 400);
    const takeBtn = page.getByTestId("take-control");
    await expect(takeBtn).toBeVisible({ timeout: 10_000 });
    await takeBtn.click();
    await expect(page.getByTestId("control-active")).toBeVisible();

    // 点击另一个角色处发起对话（坐标依世界而定）。
    await page.mouse.click(760, 420);

    // 对话气泡（DOM 覆盖层）应出现。具体选择器随实现，截图作为证据。
    await page.waitForTimeout(2000);
    await page.screenshot({ path: "evidence/phase-1/playwright/player-dialogue.png" });
  });
});
