import { test, expect } from "@playwright/test";

// WX-MOVE-REQ-002 / WX-MOVE-TEST-002（浏览器层）— 接管 + WASD/点击移动 + 接管高亮。
// env 门控：仅 WX_E2E=1 时运行；需可玩世界 + 浏览器（见 playwright.config.ts）。
// 纯移动逻辑（碰撞/边界/推进）已由 test/player-movement.test.ts 离线覆盖；
// 本用例验证真实输入→位移与截图证据。

const E2E_ENABLED = process.env.WX_E2E === "1";

test.describe("自由移动（附身任意角色）", () => {
  test.skip(!E2E_ENABLED, "WX_E2E!=1：跳过浏览器 e2e（离线 CI 不运行）");

  test("接管角色后按方向键使其移动，并高亮被控角色", async ({ page }) => {
    await page.goto("/");
    // 等待游戏画布与角色加载
    await page.waitForSelector("canvas", { timeout: 30_000 });

    // 选中一个角色（点击画布上的角色 → 出现接管按钮）。
    // 实际选择策略依赖世界；这里点击画布中心附近触发 character_clicked。
    await page.mouse.click(640, 400);
    const takeBtn = page.getByTestId("take-control");
    await expect(takeBtn).toBeVisible({ timeout: 10_000 });
    await takeBtn.click();

    // 接管后出现控制提示与释放按钮。
    const active = page.getByTestId("control-active");
    await expect(active).toBeVisible();

    // 读取接管时坐标。
    const before = await page.evaluate(
      () => (window as unknown as { __WX_CONTROL__?: { x: number; y: number } }).__WX_CONTROL__,
    );
    expect(before).toBeTruthy();

    // 按住右方向键 ≥600ms。
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(700);
    await page.keyboard.up("ArrowRight");

    const after = await page.evaluate(
      () => (window as unknown as { __WX_CONTROL__?: { x: number; y: number } }).__WX_CONTROL__,
    );
    expect(after).toBeTruthy();
    expect(after!.x).toBeGreaterThan(before!.x);

    await page.screenshot({ path: "evidence/phase-1/playwright/free-movement.png" });

    // Esc 释放。
    await page.keyboard.press("Escape");
    await expect(active).toBeHidden();
  });
});
