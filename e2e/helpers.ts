import type { Page } from "@playwright/test";

// e2e 共享工具（WX-MOVE-REQ-002 / 006 浏览器层）。
// 通过 WorldScene 暴露的只读钩子 `window.__WX_SCENE__` 精确定位真实角色精灵的屏幕坐标，
// 从而用真实鼠标点击驱动既有 pointer→sprite→character_clicked 路径（不绕过任何权威逻辑）。

export interface E2eCharacter {
  id: string;
  name: string;
  worldX: number;
  worldY: number;
  screenX: number;
  screenY: number;
  // 推荐点击点（精灵身体中心，命中更稳）；缺省回退到 screenX/Y（脚底）。
  clickX?: number;
  clickY?: number;
}

interface WxSceneHook {
  getCharacters: () => E2eCharacter[];
  isWalkableWorld: (x: number, y: number) => boolean;
  controlledId: () => string | null;
  cameraScroll: () => { x: number; y: number };
  controlledWalking: () => boolean;
  controlledSprinting: () => boolean;
  controlById: (id: string) => void;
}

declare global {
  interface Window {
    __WX_SCENE__?: WxSceneHook;
    __WX_CONTROL__?: { id: string; x: number; y: number } | null;
  }
}

// 视口安全区：避开顶栏/世界简介横幅、底部控制 HUD、以及打开后的右侧角色面板（约 380px）。
export const SAFE = { minX: 150, maxX: 1040, minY: 130, maxY: 600 };

function inSafeArea(c: E2eCharacter): boolean {
  return (
    c.screenX >= SAFE.minX &&
    c.screenX <= SAFE.maxX &&
    c.screenY >= SAFE.minY &&
    c.screenY <= SAFE.maxY
  );
}

/** 等待场景与角色精灵就绪（钩子可用且至少一个角色已生成）。 */
export async function waitForCharacters(page: Page): Promise<void> {
  await page.waitForFunction(
    () => !!window.__WX_SCENE__ && window.__WX_SCENE__.getCharacters().length > 0,
    undefined,
    { timeout: 30_000 },
  );
}

export async function getCharacters(page: Page): Promise<E2eCharacter[]> {
  return page.evaluate(() => window.__WX_SCENE__!.getCharacters());
}

/** 取某角色**当前**坐标（角色会环境游走，点击前应实时刷新，避免点空）。 */
export async function getCharacterById(
  page: Page,
  id: string,
): Promise<E2eCharacter | undefined> {
  return page.evaluate(
    (cid) => window.__WX_SCENE__!.getCharacters().find((c) => c.id === cid),
    id,
  );
}

/** 以**实时**屏幕坐标点击某真实角色精灵（消除游走导致的点偏）。返回是否成功取到坐标。 */
export async function clickCharacterFresh(page: Page, id: string): Promise<boolean> {
  const c = await getCharacterById(page, id);
  if (!c) return false;
  await page.mouse.click(c.clickX ?? c.screenX, c.clickY ?? c.screenY);
  return true;
}

export async function isWalkableWorld(page: Page, x: number, y: number): Promise<boolean> {
  return page.evaluate(([px, py]) => window.__WX_SCENE__!.isWalkableWorld(px, py), [x, y]);
}

export async function readControl(
  page: Page,
): Promise<{ id: string; x: number; y: number } | null> {
  return page.evaluate(() => window.__WX_CONTROL__ ?? null);
}

export async function readCameraScroll(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(() => window.__WX_SCENE__!.cameraScroll());
}

export async function isControlledWalking(page: Page): Promise<boolean> {
  return page.evaluate(() => window.__WX_SCENE__!.controlledWalking());
}

export async function isControlledSprinting(page: Page): Promise<boolean> {
  return page.evaluate(() => window.__WX_SCENE__!.controlledSprinting());
}

/** 按 id 接管（驱动既有 control_take 路径，不依赖像素点选）。返回被控坐标或 null。 */
export async function controlById(
  page: Page,
  id: string,
): Promise<{ id: string; x: number; y: number } | null> {
  await page.evaluate((cid) => window.__WX_SCENE__!.controlById(cid), id);
  const active = await page
    .getByTestId("control-active")
    .waitFor({ state: "visible", timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  if (!active) return null;
  return readControl(page);
}

/** 接管视口内任一角色；优先右侧可走者（便于后续右移断言）。用于多图穿行 e2e。 */
export async function controlAnyInView(
  page: Page,
): Promise<{ id: string; x: number; y: number } | null> {
  const chars = await getCharacters(page);
  if (chars.length === 0) return null;
  for (const c of chars) {
    if (await isWalkableWorld(page, c.worldX + 48, c.worldY)) {
      const ctrl = await controlById(page, c.id);
      if (ctrl) return ctrl;
    }
  }
  return controlById(page, chars[0].id);
}

export interface WxMapDebug {
  multiMap: boolean;
  activeMapId: string | null;
  maps: string[];
}

/**
 * Pin the LEGACY persistent HUD for capability specs that drive the legacy
 * NeedsHud / auto-opening Shop & Combat panels. The redesigned HUD (Phase 3 UI)
 * intentionally no longer auto-opens those panels on character selection (a
 * dedicated entry returns in a later phase), so these economy / combat / needs
 * capability checks run against the unchanged legacy UI. DEV-only override —
 * e2e runs against `vite dev`, where isRedesignedHudEnabled() honours it.
 */
export async function pinLegacyHud(page: Page): Promise<void> {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("worldx.ui.redesignedHud.v1", "0");
    } catch {
      /* localStorage unavailable — fall back to default HUD */
    }
  });
}

export async function readActiveMap(page: Page): Promise<WxMapDebug | null> {
  // travel 会触发整页重载；轮询期间可能撞上导航导致 evaluate 抛错 → 容错返回 null，让轮询重试。
  return page
    .evaluate(() => (window as unknown as { __WX_MAP__?: WxMapDebug }).__WX_MAP__ ?? null)
    .catch(() => null);
}

/**
 * 接管一个「视口内 + 右侧可走」的角色（点击真实精灵 → take-control）。
 * 点中非预期精灵（右侧空间不足）时释放换下一个。返回被控角色坐标，失败返回 null。
 */
export async function takeControlOfMovable(
  page: Page,
): Promise<{ id: string; x: number; y: number } | null> {
  // 合成多图世界中角色为随机落点：若本次没有「视口内 + 右侧可走」的候选，重载重掷一次。
  let candidates = await pickRightMovableCandidates(page);
  if (candidates.length === 0) {
    await page.reload();
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await waitForCharacters(page);
    candidates = await pickRightMovableCandidates(page);
  }
  for (const c of candidates) {
    await clickCharacterFresh(page, c.id);
    const takeBtn = page.getByTestId("take-control");
    const appeared = await takeBtn
      .waitFor({ state: "visible", timeout: 4000 })
      .then(() => true)
      .catch(() => false);
    if (!appeared) continue;
    await takeBtn.click();
    const active = await page
      .getByTestId("control-active")
      .waitFor({ state: "visible", timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    if (!active) continue;

    const ctrl = await readControl(page);
    if (ctrl && (await isWalkableWorld(page, ctrl.x + 80, ctrl.y))) return ctrl;

    await page.getByTestId("release-control").click();
    await page
      .getByTestId("control-active")
      .waitFor({ state: "hidden", timeout: 3000 })
      .catch(() => undefined);
  }
  return null;
}

/** 视口内、且向右有 ≥80px 可走空间的候选（用于 WASD/方向键移动断言）。 */
export async function pickRightMovableCandidates(page: Page): Promise<E2eCharacter[]> {
  const chars = (await getCharacters(page)).filter(inSafeArea);
  const out: E2eCharacter[] = [];
  for (const c of chars) {
    const clearances = await Promise.all(
      [24, 48, 80].map((d) => isWalkableWorld(page, c.worldX + d, c.worldY)),
    );
    if (clearances.every(Boolean)) out.push(c);
  }
  return out;
}

/** 选一个与给定角色不同、屏幕上尽量远（≥minDist）的视口内角色（对话目标）。 */
export async function pickDistinctTarget(
  page: Page,
  excludeId: string,
  minScreenDist = 140,
): Promise<E2eCharacter | null> {
  const me = await getCharacterById(page, excludeId);
  const others = (await getCharacters(page)).filter(inSafeArea).filter((c) => c.id !== excludeId);
  if (!me) return others[0] ?? null;
  let best: E2eCharacter | null = null;
  let bestDist = -1;
  for (const c of others) {
    const dist = Math.hypot(c.screenX - me.screenX, c.screenY - me.screenY);
    if (dist >= minScreenDist && dist > bestDist) {
      best = c;
      bestDist = dist;
    }
  }
  return best;
}

/** 视口内、两两屏幕距离 ≥140px 的一对候选（用于玩家主动对话）。 */
export async function pickDialoguePair(
  page: Page,
): Promise<{ initiator: E2eCharacter; target: E2eCharacter } | null> {
  const chars = (await getCharacters(page)).filter(inSafeArea);
  for (const a of chars) {
    for (const b of chars) {
      if (a.id === b.id) continue;
      const dist = Math.hypot(a.screenX - b.screenX, a.screenY - b.screenY);
      if (dist >= 140) return { initiator: a, target: b };
    }
  }
  return null;
}
