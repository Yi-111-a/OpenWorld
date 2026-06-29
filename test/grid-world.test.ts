import { describe, it, expect } from "vitest";
// 标准化九宫格世界管线 —— 纯确定性层的不变量（结构优先 / 所见即所走）。
// 见 generators/map/GRID_WORLD.md。本测试只覆盖纯逻辑（无 sharp / 无出图 / 无网络）。
import {
  buildGridLayout,
  checkConnectivity,
  deriveCollision,
  WALKABLE,
  T,
} from "../generators/map/src/grid-world.mjs";

// 全连通的 3×3 大观园设计（双向 connects）。
const DAGUAN = {
  worldName: "大观园",
  cells: [
    { row: 0, col: 0, area: "稻香村", kind: "orchard", connects: ["E", "S"] },
    { row: 0, col: 1, area: "凸碧山庄", kind: "plaza_pavilion", connects: ["W", "E", "S"] },
    { row: 0, col: 2, area: "秋爽斋", kind: "courtyard_building", connects: ["W", "S"] },
    { row: 1, col: 0, area: "假山曲廊", kind: "rockery_hill", connects: ["N", "E", "S"] },
    { row: 1, col: 1, area: "沁芳池", kind: "water_feature", connects: ["N", "S", "E", "W"] },
    { row: 1, col: 2, area: "怡红院", kind: "courtyard_building", connects: ["N", "W", "S"] },
    { row: 2, col: 0, area: "蘅芜苑", kind: "flower_garden", connects: ["N", "E"] },
    { row: 2, col: 1, area: "藕香榭", kind: "water_feature", connects: ["N", "W", "E"] },
    { row: 2, col: 2, area: "潇湘馆", kind: "bamboo_grove", connects: ["N", "W"] },
  ],
};

describe("grid-world 管线（纯确定性层）", () => {
  it("buildGridLayout 产出正确尺寸的 typed 网格", () => {
    const L = buildGridLayout(DAGUAN);
    expect(L.n).toBe(3);
    expect(L.gridW).toBe(3 * 64);
    expect(L.grid.length).toBe(192);
    expect(L.grid[0].length).toBe(192);
  });

  it("传送口图全连通 → 每格都去得到（核心：解决'几块去不了'）", () => {
    const L = buildGridLayout(DAGUAN);
    expect(L.connectivity.allReachable).toBe(true);
    expect(L.connectivity.unreachable).toEqual([]);
    expect(L.connectivity.nodeCount).toBe(9);
    expect(L.connectivity.edgeCount).toBeGreaterThanOrEqual(8); // 9 节点连通至少 8 条边
  });

  it("碰撞从网格类型确定性导出（墙/水/树/石阻挡；草/路/桥/地板/花圃可走）", () => {
    const L = buildGridLayout(DAGUAN);
    const col = deriveCollision(L.grid);
    // 中央水景格里应有 WATER（阻挡）与 FLOOR（水榭, 可走）。
    let hasWater = false, hasFloor = false;
    for (let y = 64; y < 128; y++) for (let x = 64; x < 128; x++) {
      if (L.grid[y][x] === T.WATER) hasWater = true;
      if (L.grid[y][x] === T.FLOOR) hasFloor = true;
    }
    expect(hasWater).toBe(true);
    expect(hasFloor).toBe(true);
    // collision 与 WALKABLE 集合一致。
    for (let y = 0; y < 192; y += 17) for (let x = 0; x < 192; x += 17) {
      expect(col[y][x]).toBe(WALKABLE.has(L.grid[y][x]) ? 0 : 1);
    }
  });

  it("确定性：同 design → 逐字节一致（无挂钟/随机）", () => {
    const a = buildGridLayout(DAGUAN);
    const b = buildGridLayout(DAGUAN);
    expect(JSON.stringify(a.grid)).toBe(JSON.stringify(b.grid));
    expect(a.portals).toEqual(b.portals);
  });

  it("负向：存在孤岛格 → 连通性报告它去不到", () => {
    // 2×2：左上↔右上、左上↔左下相连；右下(1,1)谁都不连 → 孤岛。
    const cells = [
      { row: 0, col: 0, kind: "plaza_pavilion", connects: ["E", "S"] },
      { row: 0, col: 1, kind: "path_garden", connects: ["W"] },
      { row: 1, col: 0, kind: "path_garden", connects: ["N"] },
      { row: 1, col: 1, kind: "courtyard_building", connects: [] },
    ];
    const cn = checkConnectivity(cells, 2);
    expect(cn.allReachable).toBe(false);
    expect(cn.unreachable).toContain("1,1");
  });

  it("仅单向声明不算连通边（必须双方互相声明）", () => {
    const cells = [
      { row: 0, col: 0, kind: "path_garden", connects: ["E"] }, // 声明向 E
      { row: 0, col: 1, kind: "path_garden", connects: [] },     // 但邻格没回声明 W
    ];
    const cn = checkConnectivity(cells, 2);
    expect(cn.allReachable).toBe(false); // (0,1) 到不了
    expect(cn.edgeCount).toBe(0);
  });
});
