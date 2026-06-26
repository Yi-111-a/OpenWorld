import { test, expect } from "@playwright/test";
import {
  waitForCharacters,
  takeControlOfMovable,
  pickDistinctTarget,
  clickCharacterFresh,
} from "./helpers";

// WX-MOVE-REQ-006 / WX-MOVE-TEST-006（浏览器层）— 被控角色主动对邻近角色发起对话。
// env 门控：仅 WX_E2E=1 时运行；需可玩世界 + 浏览器。
// 服务端往返与落库（事件 + 双方对话记忆，经既有路径）已由 test/player-dialogue.test.ts 离线覆盖。
// 本用例接管一个真实角色，再点击**另一个**真实精灵触发既有 character_clicked→player-dialogue
// 路径，验证对话气泡出现并产出截图证据（AC-006）。

const E2E_ENABLED = process.env.WX_E2E === "1";

test.describe("玩家主动对话", () => {
  test.skip(!E2E_ENABLED, "WX_E2E!=1：跳过浏览器 e2e（离线 CI 不运行）");

  test("接管后点击另一个角色发起一次对话并显示气泡", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await waitForCharacters(page);

    // 接管任一可控角色作为对话发起方（被控后不再游走，位置稳定）。
    const controlled = await takeControlOfMovable(page);
    expect(controlled, "应已接管一个角色作为对话发起方").toBeTruthy();

    // 另选一个不同、屏幕上较远的角色作为对话对象。
    const target = await pickDistinctTarget(page, controlled!.id);
    expect(target, "应有一个可对话的其他角色").toBeTruthy();

    // 点击目标真实精灵发起对话（character_clicked → initiatePlayerDialogue）。
    // 目标会环境游走，故每次以实时坐标点击并重试，直到对话气泡出现。
    // 每个角色都预建了一个默认隐藏的气泡根，这里只断言**可见**的那个出现。
    const bubble = page.locator(".character-dialogue-bubble:visible");
    let shown = false;
    for (let attempt = 0; attempt < 6 && !shown; attempt++) {
      await clickCharacterFresh(page, target!.id);
      shown = await bubble
        .first()
        .waitFor({ state: "visible", timeout: 4000 })
        .then(() => true)
        .catch(() => false);
    }
    expect(shown, "点击邻近角色后应出现对话气泡").toBe(true);

    await page.screenshot({ path: "evidence/phase-1/playwright/player-dialogue.png" });
  });
});
