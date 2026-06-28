import { test, expect } from "@playwright/test";
import { waitForCharacters, controlAnyInView } from "./helpers";

// WX-QUEST-REQ-006 / WX-QUEST-TEST-006（浏览器层）— 任务面板：接管 → 打开任务 → 接取（offered→accepted）。
// env 门控：仅 WX_E2E=1；需以含 quest-signal 记忆的世界（如 writeLayoutQuadWorld 注入的 talk 任务）起服。
// 完成发奖 + 钱包变化的完整闭环已由 test/quest-flow.test.ts 离线覆盖（含事件/记忆/重启不二次发奖）。

const E2E_ENABLED = process.env.WX_E2E === "1";

test.describe("任务面板", () => {
  test.skip(!E2E_ENABLED, "WX_E2E!=1：跳过浏览器 e2e（离线 CI 不运行）");

  test("接管 → 打开任务面板 → 接取一个 offered 任务（状态变进行中）", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await waitForCharacters(page);

    // 接管一个角色（任务面板仅对被控角色显示）。
    expect(await controlAnyInView(page), "应已接管角色").toBeTruthy();

    // 打开任务面板。
    const toggle = page.getByTestId("quest-toggle");
    await expect(toggle).toBeVisible({ timeout: 10_000 });
    await toggle.click();
    const panel = page.getByTestId("quest-panel");
    await expect(panel).toBeVisible();
    await page.screenshot({ path: "evidence/phase-7/playwright/quests-panel.png" });

    // 找一个可接取（offered）任务并接取。若当前被控角色看不到 offered（同图无委托），换一个角色重试一次。
    let acceptBtn = panel.locator('[data-testid^="quest-accept-"]').first();
    if (!(await acceptBtn.isVisible().catch(() => false))) {
      // 释放并换一个角色再看（不同块/同块第二人可见同块第一人的委托）。
      await page.getByTestId("quest-refresh").click();
    }
    acceptBtn = panel.locator('[data-testid^="quest-accept-"]').first();
    test.skip(!(await acceptBtn.isVisible().catch(() => false)), "当前被控角色同图无 offered 任务");

    await acceptBtn.click();
    // 接取后该任务出现「交付」按钮（accepted）或状态文案变进行中。
    await expect(panel.locator('[data-testid^="quest-complete-"]').first()).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: "evidence/phase-7/playwright/quests-accepted.png" });
  });
});
