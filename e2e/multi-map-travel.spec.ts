import { test, expect, type Page } from "@playwright/test";
import {
  waitForCharacters,
  controlAnyInView,
  readActiveMap,
  readControl,
  getCharacters,
} from "./helpers";

// WX-MAP-REQ-005 / WX-MAP-TEST-005（浏览器层）— 多图穿行：世界地图（节点）切图 + 切图后自由移动仍有效。
// env 门控：仅 WX_E2E=1；需**多图世界**（main_street + yamen）+ 浏览器，且服务端为新鲜世界（角色按配置归属）。
// 服务端 travel/作用域已由 test/travel.test.ts、test/sim-map-scope.test.ts 离线覆盖；像素点选接管已由 Phase 1 e2e 覆盖。
// 接管用按 id 钩子（合成多图世界角色为随机落点，规避像素点选 flaky）。

const E2E_ENABLED = process.env.WX_E2E === "1";

async function travelViaWorldMap(page: Page, mapId: string): Promise<void> {
  const node = page.getByTestId(`world-map-node-${mapId}`);
  if (!(await node.isVisible().catch(() => false))) {
    await page.getByTestId("world-map-toggle").click();
  }
  await node.click();
}

test.describe("多地图穿行", () => {
  test.skip(!E2E_ENABLED, "WX_E2E!=1：跳过浏览器 e2e（离线 CI 不运行）");

  test("世界地图：主街 → 衙门切图重建；新图自由移动仍有效", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await waitForCharacters(page);

    // 初始：多图世界、激活主街、主街有角色。
    const m0 = await readActiveMap(page);
    expect(m0?.multiMap, "应为多图世界").toBe(true);
    expect(m0?.activeMapId).toBe("main_street");
    expect(m0?.maps).toContain("yamen");
    expect((await getCharacters(page)).length, "主街应有角色").toBeGreaterThan(0);

    // 接管主街一个角色（穿行需被控角色）。
    expect(await controlAnyInView(page), "应已接管主街角色").toBeTruthy();

    // 世界地图 → 衙门：整页重建，激活图变 yamen。
    await travelViaWorldMap(page, "yamen");
    await expect
      .poll(async () => (await readActiveMap(page))?.activeMapId, { timeout: 20_000 })
      .toBe("yamen");
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await waitForCharacters(page);

    // 衙门角色已按图重建（非空，按 mapId 作用域）。
    expect((await getCharacters(page)).length, "衙门应有角色").toBeGreaterThan(0);

    // 修复①：穿行后**控制自动保持**（无需重新点选）。
    await expect(page.getByTestId("control-active")).toBeVisible({ timeout: 10_000 });
    const landed = await readControl(page);
    expect(landed, "穿行后应仍处于接管态").toBeTruthy();

    // 修复②：落点在**门附近**——衙门南门位于地图下缘，落点 y 应在地图下半部。
    expect(landed!.y, "落点应靠近衙门南门（地图下缘）").toBeGreaterThan(700);

    await page.screenshot({ path: "evidence/phase-2/playwright/travel-yamen.png" });

    // 切图后自由移动仍有效：已被控，直接方向键右移使 x 增大。
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(600);
    await page.keyboard.up("ArrowRight");
    const after = await readControl(page);
    expect(after!.x).toBeGreaterThan(landed!.x);

    await page.screenshot({ path: "evidence/phase-2/playwright/travel-yamen-moved.png" });
  });
});
