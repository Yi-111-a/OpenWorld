import { test, expect } from "@playwright/test";
import { waitForCharacters } from "./helpers";

/**
 * WX-UX-REQ-005/006/007/008 —— 活小镇第三步演出层的浏览器证据（Playwright 自动截图）。
 *
 * 运行前提（自建临时环境，绝不复用 3100/3200 的开发实例）：
 *   1) 世界拷贝（如 output/worlds/structure-play 复制到临时目录，DB 隔离）；
 *   2) 服务端：PORT=3130 WORLD_DIR=<世界拷贝> npx tsx src/index.ts（cwd=server/）；
 *   3) e2e 客户端：WX_E2E_SERVER=http://localhost:3130 WX_E2E_CLIENT_PORT=3210
 *      npx vite --config e2e/vite.e2e.config.ts
 *   4) WX_E2E=1 WX_E2E_BASE_URL=http://localhost:3210 npx playwright test e2e/living-town-stage.spec.ts
 * 截图输出：evidence/living-town-step3-ux/playwright/*.png
 *
 * 坑位（沿用既有 e2e 经验）：NPC 游走查权威位置 / UI 遮挡用 DOM click / Esc 兜底 /
 * 相机不跟随 / 日切幕布拦点击（头条用例反而依赖幕布出现）。
 */

const E2E_ENABLED = process.env.WX_E2E === "1";
const SHOT_DIR = "evidence/living-town-step3-ux/playwright";

/** 多图世界坑（沿用 living-town-ux.spec.ts）：预选 NPC 最多的图为激活图。 */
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

/** 等日切幕布（fixed + zIndex 9999）消失后再交互（沿用既有坑位注释）。 */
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

async function openWorld(page: import("@playwright/test").Page): Promise<void> {
  await seedActiveMapWithMostCharacters(page);
  await page.goto("/");
  await page.waitForSelector("canvas", { timeout: 30_000 });
  await waitForCharacters(page);
}

/** 开自动播放：点新 HUD 右上系统控制区的播放/暂停按钮（.wx-sysctl 第一个按钮，
 * 见 SystemControls.tsx —— 走真实 UI 路径 toggleAutoPlay → set_auto_play）。 */
async function startAutoPlay(page: import("@playwright/test").Page): Promise<void> {
  const playBtn = page.locator(".wx-sysctl button").first();
  await expect(playBtn).toBeVisible({ timeout: 15_000 });
  await playBtn.click();
}

test.describe("活小镇第三步（演出层：气泡/表情/跟拍/头条）", () => {
  test.skip(!E2E_ENABLED, "WX_E2E!=1：跳过浏览器 e2e（离线 CI 不运行）");

  test("心情表情：非平静 emotion → 名牌旁表情符号（截图）", async ({ page }) => {
    // 前置（环境准备脚本负责）：世界拷贝的 state.db 已把某 NPC 的 emotion_valence/arousal
    // 播种为非平静档（如 4/4 → 满足 😊）——离线确定性世界的反思 emotionShift 恒为 0、
    // 无 character_emotion 动作效果，运行期不会自发离开「平静」，故用 DB fixture 播种
    // （与根测试播种 SQLite fixtures 同一手法），客户端渲染链路（/api/characters →
    // emotionToEmoji → setEmotionIcon）为真实执行。本用例不开自动播放（emotion 每 tick 衰减）。
    test.setTimeout(120_000);
    await openWorld(page);

    await page.waitForFunction(
      () => {
        const icons = Array.from(document.querySelectorAll(".character-label__emotion-icon"));
        return icons.some(
          (el) =>
            (el as HTMLElement).style.display !== "none" &&
            (el.textContent ?? "").trim().length > 0,
        );
      },
      undefined,
      { timeout: 60_000 },
    );
    await page.screenshot({ path: `${SHOT_DIR}/mood-emoji.png` });
  });

  test("对话气泡：自动播放中出现头顶气泡，同屏 ≤ 上限（截图）", async ({ page }) => {
    test.setTimeout(900_000); // 离线单 tick ~6.5s，对话出现可能需要几十 tick。
    await openWorld(page);
    await waitForSceneCurtainGone(page);

    // 坑 4（相机不跟随）：先滚轮缩小把更大范围收进视口，说话者与其气泡才会完整在屏
    //（否则边缘角色的气泡会被视口裁掉，截图里只剩一条白边）。
    const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
    await page.mouse.move(viewport.width / 2, viewport.height / 2);
    for (let i = 0; i < 3; i++) {
      await page.mouse.wheel(0, 240);
      await page.waitForTimeout(120);
    }

    await startAutoPlay(page);

    // WX-UX-REQ-005：等到任一 DOM 对话气泡可见（display 非 none、有文本、**完整在视口内**）
    // 再截图；截图完成后复核仍满足（气泡 5s 淡出，与整页 PNG 编码耗时存在竞态——
    // 复核通过才认定截图内容确实含完整气泡，否则等下一个气泡重拍）。
    const bubbleFullyVisibleCheck = () => {
      const bubbles = Array.from(document.querySelectorAll(".character-dialogue-bubble"));
      return bubbles.some((el) => {
        const html = el as HTMLElement;
        if (html.style.display === "none" || (el.textContent ?? "").trim().length === 0) {
          return false;
        }
        const rect = html.getBoundingClientRect();
        return (
          rect.top >= 0 &&
          rect.left >= 0 &&
          rect.bottom <= window.innerHeight &&
          rect.right <= window.innerWidth &&
          rect.height > 10
        );
      });
    };
    let bubbleCaptured = false;
    for (let attempt = 0; attempt < 8 && !bubbleCaptured; attempt++) {
      await page.waitForFunction(bubbleFullyVisibleCheck, undefined, { timeout: 600_000 });
      await page.screenshot({ path: `${SHOT_DIR}/dialogue-bubbles.png` });
      bubbleCaptured = await page.evaluate(bubbleFullyVisibleCheck);
    }
    expect(bubbleCaptured, "截图时应有完整在屏的气泡（重试后）").toBe(true);

    // 同屏气泡数永不超过上限 4（WX-UX-AC-005c 的运行时验证）。
    const visibleBubbles = await page.evaluate(
      () =>
        Array.from(document.querySelectorAll(".character-dialogue-bubble")).filter(
          (el) => (el as HTMLElement).style.display !== "none",
        ).length,
    );
    expect(visibleBubbles).toBeLessThanOrEqual(4);
  });

  test("跟拍模式：人物详情「跟随」→ 相机随目标移动（截图）", async ({ page }) => {
    test.setTimeout(600_000); // 离线单 tick ~6.5s，目标游走可能需要多个 tick。
    await openWorld(page);
    await waitForSceneCurtainGone(page);

    // 直接用既有 selectCharacter 钩子选中一个 NPC（坑 1/2：游走 + UI 遮挡，像素点击不稳）。
    const target = await page.evaluate(() => {
      const scene = (window as unknown as {
        __WX_SCENE__?: { getCharacters: () => { id: string }[]; selectCharacter?: (id: string) => void };
      }).__WX_SCENE__;
      const chars = scene?.getCharacters() ?? [];
      if (chars.length === 0) return null;
      scene?.selectCharacter?.(chars[0].id);
      return chars[0].id;
    });
    expect(target, "至少应有一个角色可选中").toBeTruthy();

    await page.getByTestId("selection-details").click();

    // 「跟随」按钮在 CharacterDetail 头部（zh「跟随」/ en "Follow"）。
    const followBtn = page.getByRole("button", { name: /^(跟随|Follow)$/ }).first();
    await expect(followBtn).toBeVisible({ timeout: 10_000 });
    await followBtn.click();
    await expect(page.getByRole("button", { name: /^(取消跟随|Unfollow)$/ }).first()).toBeVisible();

    // 关掉详情面板（Esc 先被模态消费 → 只关面板不取消跟拍，正是 WX-UX-AC-007c 语义）。
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);

    // 开自动播放让目标游走，断言相机 scroll 跟着变化（CameraController.startFollow 生效）。
    await startAutoPlay(page);
    const scroll1 = await page.evaluate(() =>
      (window as unknown as { __WX_SCENE__?: { cameraScroll: () => { x: number; y: number } } })
        .__WX_SCENE__?.cameraScroll(),
    );
    await page.waitForFunction(
      (initial) => {
        const scene = (window as unknown as {
          __WX_SCENE__?: { cameraScroll: () => { x: number; y: number } };
        }).__WX_SCENE__;
        if (!scene || !initial) return false;
        const now = scene.cameraScroll();
        return Math.abs(now.x - initial.x) > 4 || Math.abs(now.y - initial.y) > 4;
      },
      scroll1,
      { timeout: 300_000 },
    );
    await page.screenshot({ path: `${SHOT_DIR}/follow-mode.png` });

    // Esc（无模态打开）→ 取消跟拍（WX-UX-AC-007d）。sessionStorage 记录同步清除。
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    const followedAfterEsc = await page.evaluate(() => {
      try {
        return sessionStorage.getItem("wx_followed_char");
      } catch {
        return "unavailable";
      }
    });
    expect(followedAfterEsc).toBeNull();
  });

  test("今日头条：跳到明早 → 日切幕布上出现报纸弹报（截图）", async ({ page }) => {
    // 本用例耗时主因：离线服务端单 tick ~6.5s，「跳到明早」批量推进最多 96 tick ≈ 10 分钟，
    // 加上前置对话积累——总预算 30 分钟（串行最后一个用例，不拖累其他用例）。
    test.setTimeout(1_800_000);
    await openWorld(page);
    await waitForSceneCurtainGone(page);

    // 先跑一段自动播放，让「今天」积累 dramScore>=3 的对话事件（头条数据源）。
    await startAutoPlay(page);
    await page.waitForFunction(
      async () => {
        const res = await fetch("/api/world/time");
        if (!res.ok) return false;
        const t = (await res.json()) as { day: number };
        const ev = await fetch(`/api/events?fromDay=${t.day}&toDay=${t.day}&type=dialogue`);
        if (!ev.ok) return false;
        const events = (await ev.json()) as { dramScore?: number }[];
        return events.some((e) => (e.dramScore ?? 0) >= 3);
      },
      undefined,
      { timeout: 600_000, polling: 3_000 },
    );

    // 「跳到明早」→ 服务端批量推进（同步循环，可能长达 ~10 分钟）→ 完成后按钮恢复可用、
    // HUD 对齐权威时间（seek_time → time_update 跨日）→ 日切幕布 "starting" → DailyHeadline。
    // 坑：SpeedMenu 先停自动播放再调 skip，但服务端可能仍有 in-flight tick → 409 忙碌拒绝、
    // 按钮恢复但日没有跨 —— 用「权威日真的 +1」为准，409 时隔几秒重试。
    const dayBefore = (await (await page.request.get("/api/world/time")).json()).day as number;
    const skipBtn = page.getByTestId("skip-to-morning");
    await expect(skipBtn).toBeVisible();
    let dayAdvanced = false;
    for (let attempt = 0; attempt < 5 && !dayAdvanced; attempt++) {
      await skipBtn.click();
      await expect(skipBtn).toBeEnabled({ timeout: 900_000 });
      const now = (await (await page.request.get("/api/world/time")).json()).day as number;
      dayAdvanced = now > dayBefore;
      if (!dayAdvanced) await page.waitForTimeout(4_000); // 等 in-flight tick 落地再重试。
    }
    expect(dayAdvanced, "跳到明早应使权威游戏日 +1（409 重试后）").toBe(true);

    const headline = page.getByTestId("daily-headline");
    await expect(headline).toBeVisible({ timeout: 60_000 });
    const text = (await headline.textContent()) ?? "";
    expect(text).toMatch(/第 \d+ 天头条：/);
    await page.screenshot({ path: `${SHOT_DIR}/daily-headline.png` });

    // 可关闭：点击卡片 → 消失。头条随幕布 4.5s 生命周期自动收场，点击可能与收场竞态——
    // 点击路径的行为断言已由组件测试（WX-UX-AC-008c）覆盖，这里容忍竞态、只保证最终消失。
    const stillVisible = await headline.isVisible().catch(() => false);
    if (stillVisible) {
      await headline.click().catch((e) => console.warn("[e2e] headline click raced fade-out:", e));
    }
    await expect(headline).toBeHidden({ timeout: 10_000 });
  });
});
