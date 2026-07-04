import { test, expect } from "@playwright/test";
import { waitForCharacters, clickCharacterFresh } from "./helpers";

/**
 * WX-UX-REQ-010 —— 人物详情面板（历史/记忆/日记）深色文字可读性浏览器证据
 * （Playwright 自动截图）。
 *
 * 运行前提（自建临时环境，绝不复用 3100/3200 的开发实例，做法与
 * e2e/living-town-stage.spec.ts 头部一致）：
 *   1) 世界拷贝：output/worlds/structure-play → 会话临时目录（含 timelines DB，隔离）
 *   2) 服务端：PORT=3131 WORLD_DIR=<拷贝> npx tsx src/index.ts（cwd=server/，离线无 key）
 *   3) e2e 客户端：WX_E2E_SERVER=http://localhost:3131 WX_E2E_CLIENT_PORT=3211
 *      npx vite --config e2e/vite.e2e.config.ts
 *   4) WX_E2E=1 WX_E2E_BASE_URL=http://localhost:3211 npx playwright test
 *      e2e/living-town-detail-readability.spec.ts
 * 截图输出：evidence/living-town-detail-fix/playwright/*.png
 *
 * 坑位（沿用既有 e2e 经验）：NPC 游走查权威位置 / UI 遮挡用 DOM click / Esc 兜底 /
 * 日切幕布拦点击 / 新版 HUD 默认路径下详情面板走 CharacterProfileAdapter → PixelModal
 * （羊皮纸浅色背景），非旧版 SidePanel（深色背景）。
 */

const E2E_ENABLED = process.env.WX_E2E === "1";
const SHOT_DIR = "evidence/living-town-detail-fix/playwright";

async function seedActiveMapWithMostCharacters(page: import("@playwright/test").Page): Promise<void> {
  const res = await page.request.get("/api/characters");
  if (!res.ok()) return;
  const chars = (await res.json()) as { mapId?: string | null }[];
  const counts = new Map<string, number>();
  for (const c of chars) {
    if (c.mapId) counts.set(c.mapId, (counts.get(c.mapId) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [mapId, count] of counts) {
    if (count > bestCount) {
      best = mapId;
      bestCount = count;
    }
  }
  if (!best) return;
  await page.addInitScript((mapId: string) => {
    try {
      sessionStorage.setItem("wx_active_map", mapId);
    } catch (err) {
      console.warn("[e2e] failed to seed active map:", err);
    }
  }, best);
}

async function waitForSceneCurtainGone(page: import("@playwright/test").Page): Promise<void> {
  await page.waitForTimeout(6000);
  await page.waitForFunction(
    () => {
      const divs = Array.from(document.querySelectorAll("div"));
      return !divs.some(
        (el) =>
          el.style.position === "fixed" &&
          el.style.zIndex === "9999" &&
          Number(getComputedStyle(el).opacity) > 0.05,
      );
    },
    undefined,
    { timeout: 30_000 },
  );
}

test.describe("人物详情面板可读性修复（WX-UX-REQ-010）", () => {
  test.skip(!E2E_ENABLED, "WX_E2E!=1：跳过浏览器 e2e（离线 CI 不运行）");

  test("详情面板三个 tab（历史/记忆/日记）在羊皮纸浅色底上文字清晰可读（截图）", async ({ page }) => {
    test.setTimeout(120_000);

    await seedActiveMapWithMostCharacters(page);
    await page.goto("/");
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await waitForCharacters(page);
    await waitForSceneCurtainGone(page);

    const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
    await page.mouse.move(viewport.width / 2, viewport.height / 2);
    for (let i = 0; i < 3; i++) {
      await page.mouse.wheel(0, 240);
      await page.waitForTimeout(120);
    }

    const characters = await page.evaluate(() => window.__WX_SCENE__!.getCharacters());
    expect(characters.length, "世界至少应有一个角色").toBeGreaterThan(0);
    const target = characters[0]!;

    let detailsVisible = false;
    for (let attempt = 0; attempt < 3 && !detailsVisible; attempt++) {
      await clickCharacterFresh(page, target.id);
      detailsVisible = await page
        .getByTestId("selection-details")
        .waitFor({ state: "visible", timeout: 2_000 })
        .then(() => true)
        .catch(() => false);
    }
    if (!detailsVisible) {
      await page.evaluate(
        (id) =>
          (window as unknown as { __WX_SCENE__?: { selectCharacter?: (id: string) => void } })
            .__WX_SCENE__?.selectCharacter?.(id),
        target.id,
      );
      detailsVisible = await page
        .getByTestId("selection-details")
        .waitFor({ state: "visible", timeout: 5_000 })
        .then(() => true)
        .catch(() => false);
    }
    expect(detailsVisible, "单击角色后应出现「详情」入口").toBe(true);

    // 打开详情面板（CharacterProfileAdapter → PixelModal，羊皮纸浅色底）。
    await page.getByTestId("selection-details").click();
    await expect(page.locator(".wx-modal__panel")).toBeVisible({ timeout: 10_000 });

    // Tab 1：历史（默认选中）。
    await expect(page.getByTestId("char-detail-tab-history")).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: `${SHOT_DIR}/detail-history-tab.png` });

    // Tab 2：记忆。
    await page.getByTestId("char-detail-tab-memory").click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOT_DIR}/detail-memory-tab.png` });

    // Tab 3：日记。
    await page.getByTestId("char-detail-tab-diary").click();
    await expect(page.getByTestId("diary-day")).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: `${SHOT_DIR}/detail-diary-tab.png` });

    await page.keyboard.press("Escape");
  });
});
