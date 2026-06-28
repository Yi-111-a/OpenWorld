import { test, expect, type Page } from "@playwright/test";
import {
  waitForCharacters,
  getCharacters,
  getCharacterById,
  takeControlOfMovable,
  readControl,
  type E2eCharacter,
} from "./helpers";

// WX-MOVE-REQ-006 / WX-MOVE-TEST-006（浏览器层）— 被控角色主动对邻近角色发起对话。
// Phase 3（UI 重设计）后触发器从「单击目标」改为「F 互动」：接管 → 走近目标（进入互动半径）
// → 按 F → React 经 request_player_dialogue 驱动既有 WorldScene.initiatePlayerDialogue（保留精灵
// 气泡、单一对话数据源、零重复）。服务端往返与落库由 test/player-dialogue.test.ts 离线覆盖。
// env 门控：仅 WX_E2E=1 时运行；需可玩世界 + 浏览器。

const E2E_ENABLED = process.env.WX_E2E === "1";
const INTERACTION_RADIUS_PX = 320; // 与 client/src/ui/utils/interaction-distance.ts 同步

/** 由两个真实角色的 world/screen 坐标反推 world→screen 仿射（缩放+偏移），用于点击任意地面点。 */
async function deriveWorldToScreen(page: Page) {
  const chars = await getCharacters(page);
  const a = chars[0];
  const b = chars.find((c) => Math.abs(c.worldX - a.worldX) > 50 && Math.abs(c.worldY - a.worldY) > 50) ?? chars[1];
  const zx = (a.screenX - b.screenX) / (a.worldX - b.worldX);
  const zy = (a.screenY - b.screenY) / (a.worldY - b.worldY);
  const ox = a.screenX - a.worldX * zx;
  const oy = a.screenY - a.worldY * zy;
  return (worldX: number, worldY: number) => ({ x: worldX * zx + ox, y: worldY * zy + oy });
}

function worldDist(a: { x?: number; y?: number }, b: { worldX: number; worldY: number }): number {
  return Math.hypot((a.x ?? 0) - b.worldX, (a.y ?? 0) - b.worldY);
}

/** 反复点击目标附近的可走地面，把被控角色走进互动半径内（目标会游走，故每次实时刷新）。 */
async function approachUntilNear(page: Page, controlledId: string, targetId: string): Promise<boolean> {
  const toScreen = await deriveWorldToScreen(page);
  for (let i = 0; i < 14; i++) {
    const target = await getCharacterById(page, targetId);
    const ctrl = await readControl(page);
    if (!target || !ctrl) return false;
    if (worldDist(ctrl, target) <= INTERACTION_RADIUS_PX) return true;
    // 朝目标方向、停在半径内侧一点的地面点（避免点到目标精灵本身）。
    const dx = target.worldX - (ctrl.x ?? 0);
    const dy = target.worldY - (ctrl.y ?? 0);
    const len = Math.hypot(dx, dy) || 1;
    const stopWorldX = target.worldX - (dx / len) * (INTERACTION_RADIUS_PX * 0.6);
    const stopWorldY = target.worldY - (dy / len) * (INTERACTION_RADIUS_PX * 0.6);
    const pt = toScreen(stopWorldX, stopWorldY);
    await page.mouse.click(pt.x, pt.y);
    await page.waitForTimeout(700);
  }
  const t = await getCharacterById(page, targetId);
  const c = await readControl(page);
  return !!(t && c && worldDist(c, t) <= INTERACTION_RADIUS_PX);
}

test.describe("玩家主动对话（F 互动）", () => {
  test.skip(!E2E_ENABLED, "WX_E2E!=1：跳过浏览器 e2e（离线 CI 不运行）");

  test("接管 → 走近另一角色 → 按 F 发起一次对话并显示气泡", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await waitForCharacters(page);

    const controlled = await takeControlOfMovable(page);
    expect(controlled, "应已接管一个角色作为对话发起方").toBeTruthy();

    // 选最近的其他角色作为目标（更易走进互动半径）。
    const chars = await getCharacters(page);
    const me = chars.find((c) => c.id === controlled!.id)!;
    const others = chars.filter((c) => c.id !== controlled!.id);
    let target: E2eCharacter | null = null;
    let best = Infinity;
    for (const c of others) {
      const d = Math.hypot(c.worldX - me.worldX, c.worldY - me.worldY);
      if (d < best) { best = d; target = c; }
    }
    expect(target, "应有一个可对话的其他角色").toBeTruthy();

    const near = await approachUntilNear(page, controlled!.id, target!.id);
    expect(near, "被控角色应走进互动半径").toBe(true);

    // 走近后按 F：React 选中最近目标并经 request_player_dialogue 触发对话。
    const bubble = page.locator(".character-dialogue-bubble:visible");
    let shown = false;
    for (let attempt = 0; attempt < 4 && !shown; attempt++) {
      await page.keyboard.press("f");
      shown = await bubble
        .first()
        .waitFor({ state: "visible", timeout: 5000 })
        .then(() => true)
        .catch(() => false);
      if (!shown) await approachUntilNear(page, controlled!.id, target!.id);
    }
    expect(shown, "走近按 F 后应出现对话气泡").toBe(true);

    await page.screenshot({ path: "evidence/phase-1/playwright/player-dialogue.png" });
  });
});
