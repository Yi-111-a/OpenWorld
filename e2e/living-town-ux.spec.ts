import { test, expect } from "@playwright/test";
import { waitForCharacters, getCharacters, clickCharacterFresh, SAFE } from "./helpers";

/**
 * WX-UX-REQ-001/002/004 —— 活小镇第一步体验面的浏览器证据（Playwright 自动截图）。
 *
 * 运行前提（与既有 e2e 相同，离线 CI 不运行）：
 *   1) 服务端已起（默认 3110，或以 WX_E2E_SERVER 指定，如 http://localhost:3100）；
 *   2) e2e 客户端已起：npx vite --config e2e/vite.e2e.config.ts（端口 3201）；
 *   3) WX_E2E=1 WX_E2E_BASE_URL=http://localhost:3201 npx playwright test e2e/living-town-ux.spec.ts
 * 截图输出：evidence/living-town-step1/playwright/*.png
 *
 * 已知坑位（沿用既有 e2e 经验）：NPC 会游走 → clickCharacterFresh 实时坐标；
 * UI 遮挡 → 面板按钮走 DOM click（locator.click）；Esc 兜底关面板；相机不跟随 → 用安全区角色。
 */

const E2E_ENABLED = process.env.WX_E2E === "1";
const SHOT_DIR = "evidence/living-town-step1/playwright";

/**
 * 多图世界坑：客户端只渲染激活图上的角色（WX-MAP 作用域），而默认激活首图 ——
 * 首图可能一个 NPC 都没有 → waitForCharacters 永远等不到。
 * 对策：先查权威 /api/characters，选 NPC 最多的 mapId，经 sessionStorage("wx_active_map")
 * 在页面加载前种下激活图（map-state.ts 的既有恢复通道，不绕过任何权威逻辑）。
 * 单图世界（mapId 均为 null）自动跳过。
 */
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

/**
 * 场景日切幕布（SceneTransition：fixed + zIndex 9999，pointerEvents:auto）会拦截点击 ——
 * 「跳到明早」后或新日开场时都会出现。注意坑：幕布在权威 time_update 到达后才出现
 * （页面加载后约 1-2s），随后 3s + 1.5s 淡出 —— 先等完整个出现窗口再断言它消失，
 * 否则检查会在幕布出现前空过。
 */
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

test.describe("活小镇第一步（快进档 + NPC 日记）", () => {
  test.skip(!E2E_ENABLED, "WX_E2E!=1：跳过浏览器 e2e（离线 CI 不运行）");

  test("快进控件：×8/×16 档与「跳到明早」可见可用（截图）", async ({ page }) => {
    await seedActiveMapWithMostCharacters(page);
    await page.goto("/");
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await waitForCharacters(page);

    // 新 HUD SpeedMenu（若世界以旧 HUD 起，×8/×16 同样已加进 TopBar data-testid=speed-8/16）
    const x8 = page.getByRole("button", { name: /×8/ }).first();
    const x16 = page.getByRole("button", { name: /×16/ }).first();
    await expect(x8).toBeVisible();
    await expect(x16).toBeVisible();

    const skipBtn = page.getByTestId("skip-to-morning");
    await expect(skipBtn).toBeVisible();

    await page.screenshot({ path: `${SHOT_DIR}/fast-forward-controls.png` });

    // 选 ×16 后点「跳到明早」：等待批量推进完成（按钮从 busy 恢复），世界时间应跨日。
    await x16.click();
    await skipBtn.click();
    await expect(skipBtn).toBeEnabled({ timeout: 120_000 });
    await page.screenshot({ path: `${SHOT_DIR}/skip-to-morning-done.png` });
  });

  test("日记面板：人物面板 → 日记 tab → 按日翻页（截图）", async ({ page }) => {
    await seedActiveMapWithMostCharacters(page);
    await page.goto("/");
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await waitForCharacters(page);
    await waitForSceneCurtainGone(page);

    // 坑 4：相机不跟随，NPC 可能全部在视口外（选中锚点 UI 只在精灵在屏时可见）
    // → 先滚轮缩小（相机既有 wheel 缩放通道）把整图收进视口，令所有精灵在屏。
    const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
    await page.mouse.move(viewport.width / 2, viewport.height / 2);
    for (let i = 0; i < 4; i++) {
      await page.mouse.wheel(0, 240);
      await page.waitForTimeout(120);
    }

    // 坑 1：NPC 会游走 → 缩放后重新取实时坐标；优先选视口内角色。
    const characters = await getCharacters(page);
    const inView = characters.filter(
      (c) => c.screenX >= 0 && c.screenX <= viewport.width && c.screenY >= 60 && c.screenY <= viewport.height,
    );
    const target = (inView.find((c) => c.screenX >= SAFE.minX && c.screenX <= SAFE.maxX) ?? inView[0] ?? characters[0])!;
    expect(target, "至少应有一个角色可点").toBeTruthy();

    // 单击 → 选中（脚下光环 + 锚定「详情」入口，WX-UX-REQ-004）；像素点击重试
    //（游走可能点空），仍不中 → 用既有 selectCharacter 钩子走同一 character_clicked
    // 路径（经济 e2e 同款兜底，不绕过任何权威逻辑）。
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

    // 坑 2：UI 遮挡 → 面板内一律 DOM click。
    await page.getByTestId("selection-details").click();

    // 日记 tab（zh:「日记」/ en: "Diary"）。
    const diaryTab = page.getByRole("button", { name: /^(日记|Diary)$/ }).first();
    await expect(diaryTab).toBeVisible({ timeout: 10_000 });
    await diaryTab.click();

    await expect(page.getByTestId("diary-text")).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: `${SHOT_DIR}/diary-panel.png` });

    // 翻页：若当前日 >1 则「前一天」可用，点它并再截图（否则跳过翻页仅留当日截图）。
    const prevBtn = page.getByTestId("diary-prev");
    if (await prevBtn.isEnabled()) {
      await prevBtn.click();
      await expect(page.getByTestId("diary-text")).toBeVisible();
      await page.screenshot({ path: `${SHOT_DIR}/diary-panel-prev-day.png` });
    }

    // 坑 3：Esc 关面板需兜底（Esc 失效则点遮罩/关闭钮由框架自行处理，不阻塞断言）。
    await page.keyboard.press("Escape");
  });
});
