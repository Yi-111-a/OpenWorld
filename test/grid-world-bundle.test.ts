import { describe, it, expect, afterAll } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
// 九宫格 → 可玩多图 bundle 桥（WX-MAP-REQ-014）。纯逻辑 + 一次落盘往返（无 sharp；PNG 用内置 zlib 编码）。
import { buildGridMapDesign, writeGridWorld } from "../generators/map/src/grid-world-bundle.mjs";

const TILE = 16, BLK = 64;

const DESIGN3 = {
  worldName: "大观园",
  cells: [
    { row: 0, col: 0, area: "稻香村", kind: "orchard", connects: ["E", "S"] },
    { row: 0, col: 1, area: "凸碧山庄", kind: "plaza_pavilion", connects: ["W", "E", "S"] },
    { row: 0, col: 2, area: "秋爽斋", kind: "courtyard_building", connects: ["W", "S"] },
    { row: 1, col: 0, area: "假山曲廊", kind: "rockery_hill", connects: ["N", "E", "S"] },
    { row: 1, col: 1, area: "沁芳池", kind: "water_feature", connects: ["N", "S", "E", "W"] },
    { row: 1, col: 2, area: "怡红院", kind: "courtyard_building", connects: ["N", "W", "S"] },
    { row: 2, col: 0, area: "蘅芜苑", kind: "flower_garden", connects: ["N", "E"] },
    { row: 2, col: 1, area: "藕香榭", kind: "path_garden", connects: ["N", "W", "E"] },
    { row: 2, col: 2, area: "潇湘馆", kind: "bamboo_grove", connects: ["N", "W"] },
  ],
};

// 2×2：含一格单向声明（不应成边）+ 一格孤岛。
const DESIGN2 = {
  worldName: "双门小苑",
  cells: [
    { row: 0, col: 0, kind: "plaza_pavilion", connects: ["E", "S"] },
    { row: 0, col: 1, kind: "path_garden", connects: ["W"] }, // 与(0,0)双向
    { row: 1, col: 0, kind: "path_garden", connects: ["N", "E"] }, // 与(0,0)双向(N)；声明 E…
    { row: 1, col: 1, kind: "courtyard_building", connects: [] }, // …但(1,1)未回声明 W → 不成边；孤岛
  ],
};

const tmpDirs: string[] = [];
afterAll(() => { for (const d of tmpDirs) rmSync(d, { recursive: true, force: true }); });

describe("grid-world-bundle 桥（WX-MAP-REQ-014）", () => {
  it("WX-MAP-AC-014①：3×3 → 9 张图；每条双向邻接恰好一对方向相反的边", () => {
    const { maps, mapGraph } = buildGridMapDesign(DESIGN3);
    expect(maps.length).toBe(9);
    // 无重复有向边。
    const keys = mapGraph.map((e: any) => `${e.fromMapId}|${e.toMapId}|${e.fromSide}|${e.toSide}`);
    expect(new Set(keys).size).toBe(keys.length);
    // 每条边都有反向边。
    const set = new Set(keys);
    for (const e of mapGraph as any[]) {
      expect(set.has(`${e.toMapId}|${e.fromMapId}|${e.toSide}|${e.fromSide}`), `缺反向: ${e.fromMapId}->${e.toMapId}`).toBe(true);
    }
    expect(mapGraph.length % 2).toBe(0);
  });

  it("WX-MAP-AC-014①负向：单向声明不成边、孤岛格不入任何边", () => {
    const { maps, mapGraph } = buildGridMapDesign(DESIGN2, { n: 2 });
    expect(maps.length).toBe(4);
    // 仅 (0,0)-(0,1) 与 (0,0)-(1,0) 两条无向邻接 → 4 条有向边。
    expect(mapGraph.length).toBe(4);
    // 孤岛 (1,1) 不出现在任何边。
    const isolated = "cell_1_1";
    for (const e of mapGraph as any[]) {
      expect(e.fromMapId).not.toBe(isolated);
      expect(e.toMapId).not.toBe(isolated);
    }
  });

  it("WX-MAP-AC-014②：每条边的传送口落在该图可走格、且在声明的那条边一侧", () => {
    const { maps, mapGraph } = buildGridMapDesign(DESIGN3);
    const byId = new Map(maps.map((m: any) => [m.id, m]));
    const sideCell = (side: string) =>
      side === "east" ? { axis: "x", val: BLK - 2 } : side === "west" ? { axis: "x", val: 1 }
        : side === "north" ? { axis: "y", val: 1 } : { axis: "y", val: BLK - 2 };
    for (const e of mapGraph as any[]) {
      const fromMap: any = byId.get(e.fromMapId);
      const cx = Math.floor(e.fromPortal.x / TILE), cy = Math.floor(e.fromPortal.y / TILE);
      expect(fromMap.subColl[cy][cx], `${e.fromMapId} ${e.fromSide} 落点应可走`).toBe(0); // 0=可走
      const s = sideCell(e.fromSide);
      expect(s.axis === "x" ? cx : cy, `${e.fromMapId} ${e.fromSide} 应在该边一侧`).toBe(s.val);
    }
  });

  it("WX-MAP-AC-014④：同 design 两次 buildGridMapDesign 深相等（含 portal 坐标）", () => {
    const a = buildGridMapDesign(DESIGN3);
    const b = buildGridMapDesign(DESIGN3);
    expect(JSON.stringify(a.mapGraph)).toBe(JSON.stringify(b.mapGraph));
    expect(JSON.stringify(a.maps)).toBe(JSON.stringify(b.maps));
  });

  it("单格世界：n=1 → 1 张图、0 条边（向后兼容超集）", () => {
    const one = { worldName: "独园", cells: [{ row: 0, col: 0, area: "孤馆", kind: "courtyard_building", connects: [] }] };
    const { maps, mapGraph } = buildGridMapDesign(one, { n: 1 });
    expect(maps.length).toBe(1);
    expect(mapGraph.length).toBe(0);
  });

  it("WX-MAP-AC-014③：writeGridWorld 落盘 world.json 与既有多图 bundle 同形", () => {
    const dir = mkdtempSync(join(tmpdir(), "gridworld-"));
    tmpDirs.push(dir);
    const ref = buildGridMapDesign(DESIGN3);
    writeGridWorld(DESIGN3, dir);
    const world = JSON.parse(readFileSync(join(dir, "config", "world.json"), "utf8"));
    expect(Array.isArray(world.maps)).toBe(true);
    expect(world.maps.length).toBe(9);
    for (const m of world.maps) {
      for (const k of ["id", "name", "locations", "mainAreaPoints", "worldSize", "assets"]) {
        expect(m[k], `map ${m.id} 缺字段 ${k}`).toBeDefined();
      }
      expect(m.worldSize.gridWidth).toBe(BLK);
    }
    expect(Array.isArray(world.mapGraph)).toBe(true);
    expect(world.mapGraph.length).toBe(ref.mapGraph.length);
    // 资产文件落盘（抽查一张图的 walkable-grid）。
    const wg = JSON.parse(readFileSync(join(dir, "map", "cell_0_0", "05-walkable-grid.json"), "utf8"));
    expect(wg.gridWidth).toBe(BLK);
    expect(wg.grid.length).toBe(BLK);
  });
});
