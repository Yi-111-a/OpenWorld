import { test, expect, type Page } from "@playwright/test";
import { waitForCharacters, getCharacters, controlById, pinLegacyHud } from "./helpers";

// WX-ECON-REQ-006 / WX-ECON-TEST-006（浏览器层）—— 购物：
// 接管一个角色 → 点开另一个 NPC 的商铺 → 购买一件 → 钱包(🪙)减少、货架余量减一、背包多一件。
// env 门控：仅 WX_E2E=1；需含 vendors.json 的多角色世界 + 浏览器（服务端 travel/buy 已离线单测覆盖）。

const E2E_ENABLED = process.env.WX_E2E === "1";

async function selectCharacter(page: Page, id: string): Promise<void> {
  await page.evaluate(
    (cid) => (window as unknown as { __WX_SCENE__: { selectCharacter: (s: string) => void } }).__WX_SCENE__.selectCharacter(cid),
    id,
  );
}

async function readShopGold(page: Page): Promise<number> {
  const txt = (await page.getByTestId("shop-gold").textContent()) ?? "";
  const m = txt.replace(/[^0-9]/g, "");
  return m ? Number(m) : NaN;
}

test.describe("购物（玩家向 NPC 购买）", () => {
  test.skip(!E2E_ENABLED, "WX_E2E!=1：跳过浏览器 e2e（离线 CI 不运行）");

  test("接管后打开 NPC 商铺，买一件 → 金币减少、货架减一、背包多一件", async ({ page }) => {
    await pinLegacyHud(page);
    await page.goto("/");
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await waitForCharacters(page);

    const chars = await getCharacters(page);
    expect(chars.length, "需至少两个同图角色（买家+摊主）").toBeGreaterThanOrEqual(2);
    const buyer = chars[0];
    const seller = chars[1];

    // 接管买家。
    const ctrl = await controlById(page, buyer.id);
    expect(ctrl, "应已接管买家").toBeTruthy();

    // 打开摊主商铺。
    await selectCharacter(page, seller.id);
    await expect(page.getByTestId("shop-panel")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("shop-occupation")).toBeVisible();

    const goldBefore = await readShopGold(page);
    expect(goldBefore).toBeGreaterThan(0);

    // 选第一个可买的货（按钮未禁用），记录其 goodId。
    const buyButtons = page.locator('[data-testid^="buy-"]:not([disabled])');
    await expect(buyButtons.first()).toBeVisible({ timeout: 10_000 });
    const firstBuy = buyButtons.first();
    const testId = await firstBuy.getAttribute("data-testid");
    const goodId = testId!.replace(/^buy-/, "");

    // 记录该货购买前余量（行文本里的 ×N）。
    const rowText0 = (await page.getByTestId(`buy-${goodId}`).locator("xpath=ancestor::div[1]").textContent()) ?? "";
    const qtyBefore = Number((rowText0.match(/×(\d+)/) ?? [])[1] ?? "0");

    await page.screenshot({ path: "evidence/phase-3/playwright/shop-before.png" });

    await firstBuy.click();

    // 金币减少。
    await expect.poll(async () => readShopGold(page), { timeout: 10_000 }).toBeLessThan(goldBefore);

    // 该货余量减一（或售罄消失）。
    await expect
      .poll(async () => {
        const row = page.getByTestId(`buy-${goodId}`);
        if ((await row.count()) === 0) return qtyBefore - 1; // 售罄按钮可能 disabled 仍在
        const t = (await row.locator("xpath=ancestor::div[1]").textContent()) ?? "";
        return Number((t.match(/×(\d+)/) ?? [])[1] ?? "-1");
      }, { timeout: 10_000 })
      .toBe(qtyBefore - 1);

    // 背包多一件（出现一个卖出按钮）。
    await expect(page.locator('[data-testid^="sell-"]').first()).toBeVisible({ timeout: 10_000 });

    await page.screenshot({ path: "evidence/phase-3/playwright/shop-after.png" });
  });
});
