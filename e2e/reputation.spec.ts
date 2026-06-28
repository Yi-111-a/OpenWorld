import { test, expect, type Page } from "@playwright/test";
import { waitForCharacters, getCharacters, controlById, pinLegacyHud } from "./helpers";

// WX-REP-REQ-006 / WX-REP-AC-006（浏览器层）—— 声望可见：
// 接管买家 → 打开某 NPC 商铺 → 面板显示「对你的态度」层级 + 分值；买入一次后声望分值上升（live）。
// env 门控：仅 WX_E2E=1（离线 CI 不运行）。声望调价/折扣的精确数值已由 test/reputation-buy.test.ts 离线覆盖。

const E2E_ENABLED = process.env.WX_E2E === "1";

async function selectCharacter(page: Page, id: string): Promise<void> {
  await page.evaluate(
    (cid) => (window as unknown as { __WX_SCENE__: { selectCharacter: (s: string) => void } }).__WX_SCENE__.selectCharacter(cid),
    id,
  );
}

async function readRepScore(page: Page): Promise<number> {
  const txt = (await page.getByTestId("shop-reputation-score").textContent()) ?? "";
  const m = txt.match(/-?\d+/);
  return m ? Number(m[0]) : NaN;
}

test.describe("声望可见（商铺面板）", () => {
  test.skip(!E2E_ENABLED, "WX_E2E!=1：跳过浏览器 e2e（离线 CI 不运行）");

  test("打开 NPC 商铺 → 显示态度层级+分值；买入一次后声望上升", async ({ page }) => {
    await pinLegacyHud(page);
    await page.goto("/");
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await waitForCharacters(page);

    const chars = await getCharacters(page);
    expect(chars.length, "需至少两个同图角色（买家+摊主）").toBeGreaterThanOrEqual(2);
    const buyer = chars[0];
    const seller = chars[1];

    // 接管买家并打开摊主商铺。
    expect(await controlById(page, buyer.id), "应已接管买家").toBeTruthy();
    await selectCharacter(page, seller.id);
    await expect(page.getByTestId("shop-panel")).toBeVisible({ timeout: 10_000 });

    // 声望条可见：层级 + 分值（陌生买家 → 中立 0）。
    const repBadge = page.getByTestId("shop-reputation");
    await expect(repBadge).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("shop-reputation-tier")).toBeVisible();
    const score0 = await readRepScore(page);
    expect(Number.isNaN(score0)).toBe(false);
    await page.screenshot({ path: "evidence/phase-8/playwright/reputation-before.png" });

    // 买入一件可买的货 → 卖家对买家声望 +3（npc_goods_sold），面板分值上升。
    const buyButtons = page.locator('[data-testid^="buy-"]:not([disabled])');
    await expect(buyButtons.first()).toBeVisible({ timeout: 10_000 });
    await buyButtons.first().click();

    await expect.poll(async () => readRepScore(page), { timeout: 10_000 }).toBeGreaterThan(score0);
    await page.screenshot({ path: "evidence/phase-8/playwright/reputation-after.png" });
  });
});
