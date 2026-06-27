import { test, expect, type Page } from "@playwright/test";
import {
  waitForCharacters,
  controlAnyInView,
  readActiveMap,
  readControl,
  getCharacters,
} from "./helpers";

// WX-MAP-REQ-010 / WX-MAP-TEST-010（浏览器层）— 无缝 2×2 大世界穿行：经世界地图在 4 块间切图 + 切图后自由移动仍有效。
// env 门控：仅 WX_E2E=1；需以 writeQuadWorld 产物（4 块 q_0_0..q_1_1）为世界起服。
// 服务端 travel/作用域已由 test/travel.test.ts、test/sim-map-scope.test.ts 离线覆盖；本用例验证 2×2 穿行可达 + 切图后移动。

const E2E_ENABLED = process.env.WX_E2E === "1";

async function travelViaWorldMap(page: Page, mapId: string): Promise<void> {
  const node = page.getByTestId(`world-map-node-${mapId}`);
  if (!(await node.isVisible().catch(() => false))) {
    await page.getByTestId("world-map-toggle").click();
  }
  await node.click();
  await expect
    .poll(async () => (await readActiveMap(page))?.activeMapId, { timeout: 20_000 })
    .toBe(mapId);
  await page.waitForSelector("canvas", { timeout: 30_000 });
  await waitForCharacters(page);
}

test.describe("无缝 2×2 大世界穿行", () => {
  test.skip(!E2E_ENABLED, "WX_E2E!=1：跳过浏览器 e2e（离线 CI 不运行）");

  test("世界地图在四块间穿行可达，切图后自由移动仍有效", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await waitForCharacters(page);

    // 初始：多图世界、四块、起始块有角色。
    const m0 = await readActiveMap(page);
    expect(m0?.multiMap, "应为多图世界").toBe(true);
    expect(m0?.maps?.length, "应为 2×2 = 4 块").toBe(4);
    expect((await getCharacters(page)).length, "起始块应有角色").toBeGreaterThan(0);

    // 接管一个角色（穿行需被控）。
    expect(await controlAnyInView(page), "应已接管起始块角色").toBeTruthy();

    // 经世界地图依次穿到相邻块，每块都应能切到并有角色（接缝主路连通、落点在路）。
    const visitOrder = ["q_0_1", "q_1_1", "q_1_0", "q_0_0"];
    for (const mapId of visitOrder) {
      await travelViaWorldMap(page, mapId);
      expect((await getCharacters(page)).length, `${mapId} 应有角色`).toBeGreaterThan(0);
      await page.screenshot({ path: `evidence/phase-6/playwright/quad-${mapId}.png` });
    }

    // 切图后自由移动仍有效：再次确保被控并右移使 x 增大。
    const ctrl = (await readControl(page)) ?? (await controlAnyInView(page));
    expect(ctrl, "末块应处于接管态").toBeTruthy();
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(600);
    await page.keyboard.up("ArrowRight");
    const after = await readControl(page);
    expect(after!.x).toBeGreaterThan(ctrl!.x);
    await page.screenshot({ path: "evidence/phase-6/playwright/quad-moved.png" });
  });
});
