import { test, expect } from "@playwright/test";
import {
  waitForCharacters,
  readControl,
  isWalkableWorld,
  readCameraScroll,
  isControlledWalking,
  isControlledSprinting,
  takeControlOfMovable,
} from "./helpers";

// WX-MOVE-REQ-002 / WX-MOVE-TEST-002（浏览器层）— 接管 + 方向键移动 + 接管高亮 + 双击加速跑。
// env 门控：仅 WX_E2E=1 时运行；需可玩世界 + 浏览器（见 playwright.config.ts）。
// 纯移动逻辑（碰撞/边界/推进/加速判定）已由 test/player-movement.test.ts 离线覆盖；
// 本用例点击**真实角色精灵**（坐标取自 WorldScene 只读钩子）走既有 pointer→character_clicked
// 路径接管，再以真实键盘输入验证位移/动画/相机/加速并产出截图证据（AC-002）。

const E2E_ENABLED = process.env.WX_E2E === "1";

test.describe("自由移动（附身任意角色）", () => {
  test.skip(!E2E_ENABLED, "WX_E2E!=1：跳过浏览器 e2e（离线 CI 不运行）");

  test("接管角色后按方向键使其右移 ≥24px 且落点可走，并高亮被控角色", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await waitForCharacters(page);

    const controlled = await takeControlOfMovable(page);
    expect(controlled, "应已接管一个右侧可走的角色").toBeTruthy();

    const before = await readControl(page);
    expect(before).toBeTruthy();
    const camBefore = await readCameraScroll(page);

    // 按住右方向键 ≥600ms。
    await page.keyboard.down("ArrowRight");
    // 移动中应播放行走动画（WX-MOVE-REQ-002：复用精灵四向行走帧，区别于待机帧）。
    await expect.poll(() => isControlledWalking(page), { timeout: 2000 }).toBe(true);
    await page.waitForTimeout(800);
    await page.keyboard.up("ArrowRight");

    const after = await readControl(page);
    expect(after).toBeTruthy();
    const camAfter = await readCameraScroll(page);
    // AC-002：x 增加 ≥24px。
    expect(after!.x - before!.x).toBeGreaterThanOrEqual(24);
    // AC-002：落点 isWalkable 为真。
    expect(await isWalkableWorld(page, after!.x, after!.y)).toBe(true);
    // 接管时方向键只移动人物、不平移相机（相机滚动保持不变）。
    expect(Math.abs(camAfter.x - camBefore.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(camAfter.y - camBefore.y)).toBeLessThanOrEqual(1);

    await page.screenshot({ path: "evidence/phase-1/playwright/free-movement.png" });

    // 松开方向键后停止行走动画，恢复待机。
    await expect.poll(() => isControlledWalking(page), { timeout: 2000 }).toBe(false);

    // Esc 释放。
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("control-active")).toBeHidden();
  });

  test("双击方向键进入加速跑，松开后退出", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await waitForCharacters(page);

    const controlled = await takeControlOfMovable(page);
    expect(controlled, "应已接管一个右侧可走的角色").toBeTruthy();
    expect(await isControlledSprinting(page)).toBe(false);

    // 双击并保持右方向键：按下→松开→立即再次按下并保持 → 加速跑。
    // 检测按真实 keydown 事件时间戳判定双击（不依赖帧率），故连续派发即可（间隔 <300ms 窗口）。
    await page.keyboard.down("ArrowRight");
    await page.keyboard.up("ArrowRight");
    await page.keyboard.down("ArrowRight");
    await expect.poll(() => isControlledSprinting(page), { timeout: 2000 }).toBe(true);

    await page.screenshot({ path: "evidence/phase-1/playwright/sprint.png" });

    // 松开全部方向键 → 退出加速。
    await page.keyboard.up("ArrowRight");
    await expect.poll(() => isControlledSprinting(page), { timeout: 2000 }).toBe(false);

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("control-active")).toBeHidden();
  });
});
