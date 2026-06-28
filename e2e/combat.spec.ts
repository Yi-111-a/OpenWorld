import { test, expect, type Page } from "@playwright/test";
import { waitForCharacters, getCharacters, controlById, pinLegacyHud } from "./helpers";

// WX-COMBAT-REQ-004 / WX-COMBAT-TEST-004（浏览器层）—— 战斗面板：
// 接管一个角色 → 单击另一个角色 → 出现战斗面板（目标 hp + 攻击按钮）→ 攻击 → hp 下降。
// env 门控：仅 WX_E2E=1（离线 CI 不运行）。攻击结算/非法矩阵已由 test/combat-flow.test.ts 离线覆盖。

const E2E_ENABLED = process.env.WX_E2E === "1";

async function selectCharacter(page: Page, id: string): Promise<void> {
  await page.evaluate(
    (cid) => (window as unknown as { __WX_SCENE__: { selectCharacter: (s: string) => void } }).__WX_SCENE__.selectCharacter(cid),
    id,
  );
}

async function readTargetHp(page: Page): Promise<number> {
  const txt = (await page.getByTestId("combat-target-hp").textContent()) ?? "";
  const m = txt.match(/\d+/);
  return m ? Number(m[0]) : NaN;
}

test.describe("战斗面板", () => {
  test.skip(!E2E_ENABLED, "WX_E2E!=1：跳过浏览器 e2e（离线 CI 不运行）");

  test("接管 → 单击另一角色 → 出现战斗面板 → 攻击使目标 hp 下降", async ({ page }) => {
    await pinLegacyHud(page);
    await page.goto("/");
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await waitForCharacters(page);

    const chars = await getCharacters(page);
    expect(chars.length, "需至少两个同图角色").toBeGreaterThanOrEqual(2);
    const attacker = chars[0];
    const target = chars[1];

    expect(await controlById(page, attacker.id), "应已接管攻击者").toBeTruthy();
    await selectCharacter(page, target.id);

    const panel = page.getByTestId("combat-panel");
    await expect(panel).toBeVisible({ timeout: 10_000 });
    const hp0 = await readTargetHp(page);
    expect(Number.isNaN(hp0)).toBe(false);
    await page.screenshot({ path: "evidence/phase-10/playwright/combat-before.png" });

    await page.getByTestId("combat-attack").click();
    await expect.poll(async () => readTargetHp(page), { timeout: 10_000 }).toBeLessThan(hp0);
    await page.screenshot({ path: "evidence/phase-10/playwright/combat-after.png" });
  });
});
