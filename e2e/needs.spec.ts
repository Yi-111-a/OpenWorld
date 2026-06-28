import { test, expect, type Page } from "@playwright/test";
import { waitForCharacters, getCharacters, controlById, pinLegacyHud } from "./helpers";

// WX-NEED-REQ-004 / WX-NEED-TEST-004（浏览器层）—— 数值 HUD + 用物品：
// 接管角色 → HUD 显示 ❤️/⚡ 两条 → 向食肆买一件吃食 → 背包出现「用」→ 点用 → 状态提示、物品消耗。
// env 门控：仅 WX_E2E=1；世界含 vendors.json（食肆 NPC 卖 consumable）。

const E2E_ENABLED = process.env.WX_E2E === "1";

async function selectCharacter(page: Page, id: string): Promise<void> {
  await page.evaluate(
    (cid) => (window as unknown as { __WX_SCENE__: { selectCharacter: (s: string) => void } }).__WX_SCENE__.selectCharacter(cid),
    id,
  );
}

test.describe("玩家数值与需求", () => {
  test.skip(!E2E_ENABLED, "WX_E2E!=1：跳过浏览器 e2e（离线 CI 不运行）");

  test("接管显示生命/体力条；买吃食并使用", async ({ page }) => {
    await pinLegacyHud(page);
    await page.goto("/");
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await waitForCharacters(page);

    const ids = (await getCharacters(page)).map((c) => c.id);
    const buyer = ids.find((i) => i.includes("main_street_0")) ?? ids[0];
    const seller = ids.find((i) => i.includes("main_street_1")) ?? ids[1];
    expect(buyer && seller && buyer !== seller).toBeTruthy();

    // 接管买家 → 出现数值 HUD。
    expect(await controlById(page, buyer), "应已接管买家").toBeTruthy();
    await expect(page.getByTestId("needs-hud")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("needs-hp")).toBeVisible();
    await expect(page.getByTestId("needs-stamina")).toBeVisible();

    // 打开食肆 NPC 商铺（卖 consumable 吃食）。
    await selectCharacter(page, seller);
    await expect(page.getByTestId("shop-panel")).toBeVisible({ timeout: 10_000 });

    // 买第一件可买的货（食肆只卖 consumable）。
    const buyButtons = page.locator('[data-testid^="buy-"]:not([disabled])');
    await expect(buyButtons.first()).toBeVisible({ timeout: 10_000 });
    await buyButtons.first().click();

    // 背包出现「用」按钮 → 点用 → 状态提示。
    const useBtn = page.locator('[data-testid^="use-"]').first();
    await expect(useBtn).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: "evidence/phase-4/playwright/needs-before-use.png" });

    await useBtn.click();
    await expect(page.getByTestId("shop-status")).toContainText("用了", { timeout: 10_000 });

    await page.screenshot({ path: "evidence/phase-4/playwright/needs-after-use.png" });
  });
});
