import { describe, it, expect } from "vitest";
// WX-GEN-REQ-012 / WX-MAP-REQ-016 — 全局 Blueprint（连续坐标 → 切片 → 道路穿越产 portal）。
// 守护「去棋盘 + 连通 + 可玩 bundle + 确定性」核心不变量。纯逻辑（无 sharp/IO/网络）。
import { buildGlobalWorldBlueprint } from "../generators/map/src/grid-global-blueprint.mjs";
import { reviewGlobalLayout } from "../generators/map/src/grid-layout-review.mjs";
import { buildGlobalMapDesign } from "../generators/map/src/grid-world-bundle.mjs";
import { T, WALKABLE } from "../generators/map/src/grid-content.mjs";

const DESIGN = {
  worldName: "宋代河岸城镇",
  originalPrompt: "宋代河岸城镇：商业街沿河弯曲，中心市场近河湾，北居民院落，东北铁匠工坊，西森林小径通水榭，南花园仓储",
  paletteHint: "宋代工笔",
  seed: 271828,
};
const OPT = { n: 3, blk: 64, seed: 271828 };
const bp = buildGlobalWorldBlueprint(DESIGN, OPT);
const review = reviewGlobalLayout(bp);
const isRoad = (v: number) => v === T.ROAD || v === T.BRIDGE;

describe("grid-global-blueprint：确定性 + 全局结构", () => {
  it("WX-GEN-AC-012①：同 design+seed → grid/portals/pois 逐字节一致", () => {
    const a = buildGlobalWorldBlueprint(DESIGN, OPT);
    const b = buildGlobalWorldBlueprint(DESIGN, OPT);
    expect(JSON.stringify(a.grid)).toBe(JSON.stringify(b.grid));
    expect(JSON.stringify(a.portals)).toBe(JSON.stringify(b.portals));
    expect(JSON.stringify(a.pois)).toBe(JSON.stringify(b.pois));
  });

  it("WX-GEN-AC-012②：完整世界可走区收敛为单一连通块（无孤岛草地/不可达建筑）", () => {
    expect(bp.connectivity.walkableComponents).toBe(1);
    expect(bp.connectivity.walkableLargestFraction).toBeGreaterThan(0.5);
  });

  it("WX-GEN-AC-012③：所有内容 tile 旅行图可达（无空岛）", () => {
    expect(bp.connectivity.tileTravelAllReachable).toBe(true);
    expect(bp.connectivity.tileTravelUnreachable).toEqual([]);
  });
});

describe("grid-global-blueprint：去棋盘指标", () => {
  it("WX-GEN-AC-014①：非全邻接（启用边界 < 全部内部边界，但仍连通）", () => {
    expect(review.enabledAdjacencyRatio).toBeLessThan(1);
    expect(review.enabledAdjacencyRatio).toBeGreaterThan(0.2);
  });

  it("WX-GEN-AC-014②：portal 不全在边中点", () => {
    expect(review.centeredPortalRatio).toBeLessThan(0.5);
  });

  it("WX-GEN-AC-014③：道路不沿 tile 边界大面积铺", () => {
    expect(review.tileBoundaryRoadRatio).toBeLessThan(0.12);
  });

  it("WX-GEN-AC-014④：道路非满图直角（轴向占比低）+ 存在环路", () => {
    expect(review.roadAxisDominance).toBeLessThan(0.7);
    expect(review.loopCount).toBeGreaterThanOrEqual(1);
  });

  it("WX-GEN-AC-014⑤：道路层级存在（主路 + 小径 至少两级）", () => {
    expect(review.majorRoadCount).toBeGreaterThanOrEqual(1);
    expect(review.majorRoadCount + review.secondaryRoadCount + review.footpathCount).toBe(bp.roads.length);
    const tiers = [review.majorRoadCount, review.secondaryRoadCount, review.footpathCount].filter((x) => x > 0).length;
    expect(tiers).toBeGreaterThanOrEqual(2);
  });

  it("WX-GEN-AC-014⑥：结构跨 tile（道路跨界 + checkerboard 通过）", () => {
    expect(review.crossTileRoad).toBeGreaterThanOrEqual(2);
    expect(review.pass).toBe(true);
  });
});

describe("grid-global-blueprint：portal 由道路穿越边界产生", () => {
  it("WX-MAP-AC-016①：每个 portal 两侧落点皆为道路，且世界沿边坐标对齐", () => {
    expect(bp.portals.length).toBeGreaterThan(0);
    for (const p of bp.portals) {
      const aTile = bp.grid; // 用全局网格按世界坐标验证
      const aw = { x: p.aCol * bp.blk + p.aLocal.x, y: p.aRow * bp.blk + p.aLocal.y };
      const bw = { x: p.bCol * bp.blk + p.bLocal.x, y: p.bRow * bp.blk + p.bLocal.y };
      expect(isRoad(aTile[aw.y][aw.x])).toBe(true);
      expect(isRoad(aTile[bw.y][bw.x])).toBe(true);
      // 对齐：垂直边界两侧同 y；水平边界两侧同 x。
      if (p.aDir === "E") expect(aw.y).toBe(bw.y);
      else expect(aw.x).toBe(bw.x);
    }
  });

  it("WX-MAP-AC-016②：portal 不全部位于边中点", () => {
    const HALF = bp.blk >> 1;
    const centered = bp.portals.filter((p: any) => {
      const along = p.aDir === "E" ? p.world.y - p.aRow * bp.blk : p.world.x - p.aCol * bp.blk;
      return Math.abs(along - HALF) <= 1;
    });
    expect(centered.length).toBeLessThan(bp.portals.length);
  });
});

describe("grid-global-blueprint：建筑/内容切片合法", () => {
  it("WX-GEN-AC-012④：单栋建筑不跨 tile 边界", () => {
    for (let r = 0; r < bp.n; r++) for (let c = 0; c < bp.n; c++) {
      for (const it of bp.tiles[r][c].items) {
        expect(it.x).toBeGreaterThanOrEqual(0);
        expect(it.y).toBeGreaterThanOrEqual(0);
        expect(it.x + it.w).toBeLessThanOrEqual(bp.blk);
        expect(it.y + it.h).toBeLessThanOrEqual(bp.blk);
      }
    }
  });

  it("WX-GEN-AC-012⑤：每个 tile 至少有内容（POI 覆盖 → 无空图）", () => {
    let withContent = 0;
    for (let r = 0; r < bp.n; r++) for (let c = 0; c < bp.n; c++) if (bp.tiles[r][c].items.length) withContent++;
    expect(withContent).toBe(bp.n * bp.n);
  });

  it("WX-GEN-AC-013①：集成后整图含跨 tile 地形（水/林），且不退化成 tile 矩形", () => {
    let water = 0, tree = 0, boundaryWaterBothSides = false;
    const W = bp.gridW;
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      if (bp.grid[y][x] === T.WATER || bp.grid[y][x] === T.BRIDGE) water++;
      if (bp.grid[y][x] === T.TREE) tree++;
    }
    // 至少一条内部垂直边界两侧都有水（河/湖跨 tile）。
    for (let yy = 0; yy < W && !boundaryWaterBothSides; yy++) {
      for (let k = 1; k < bp.n; k++) {
        const xb = k * bp.blk;
        if ((bp.grid[yy][xb - 1] === T.WATER) && (bp.grid[yy][xb] === T.WATER)) { boundaryWaterBothSides = true; break; }
      }
    }
    expect(water).toBeGreaterThan(0);
    expect(tree).toBeGreaterThan(0);
    expect(boundaryWaterBothSides).toBe(true);
  });

  it("WX-GEN-AC-015①：建筑成簇（存在某 tile ≥2 栋建筑）且复用内饰（建筑内有家具）", () => {
    let maxBuildingsInTile = 0, hasFurniture = false;
    const FURN = new Set([T.BED, T.TABLE, T.COUNTER, T.SHELF, T.FORGE, T.ANVIL, T.FURNITURE_SOLID, T.FURNITURE_SOFT]);
    for (let r = 0; r < bp.n; r++) for (let c = 0; c < bp.n; c++) {
      const nb = bp.tiles[r][c].items.filter((it: any) => it.kind === "building").length;
      if (nb > maxBuildingsInTile) maxBuildingsInTile = nb;
    }
    const W = bp.gridW;
    for (let y = 0; y < W && !hasFurniture; y++) for (let x = 0; x < W; x++) if (FURN.has(bp.grid[y][x])) { hasFurniture = true; break; }
    expect(maxBuildingsInTile).toBeGreaterThanOrEqual(2);
    expect(hasFurniture).toBe(true);
  });
});

describe("grid-global-blueprint → 可玩 bundle", () => {
  it("WX-MAP-AC-016③：buildGlobalMapDesign → n² 图；mapGraph 双向成对；显式 portal 落在目标图可走格", () => {
    const { maps, mapGraph } = buildGlobalMapDesign(bp);
    expect(maps.length).toBe(bp.n * bp.n);
    // 每条有向边都有反向边。
    const key = (e: any) => `${e.fromMapId}|${e.toMapId}`;
    const set = new Set(mapGraph.map(key));
    for (const e of mapGraph) expect(set.has(`${e.toMapId}|${e.fromMapId}`)).toBe(true);
    expect(mapGraph.length % 2).toBe(0);
    // 每条边都有 fromPortal/toPortal，且 toPortal 落在目标图可走格。
    const byId = new Map(maps.map((m: any) => [m.id, m]));
    for (const e of mapGraph) {
      expect(e.fromPortal).toBeTruthy();
      expect(e.toPortal).toBeTruthy();
      const tgt: any = byId.get(e.toMapId);
      const cx = Math.floor(e.toPortal.x / tgt.tile), cy = Math.floor(e.toPortal.y / tgt.tile);
      expect(tgt.subColl[cy][cx]).toBe(0); // 可走
    }
  });

  it("WX-MAP-AC-016④：bundle maps 携带 worldSize/assets/locations 等运行时必需字段", () => {
    const { maps } = buildGlobalMapDesign(bp);
    for (const m of maps) {
      expect(m.worldSize.gridWidth).toBe(bp.blk);
      expect(m.assets.tmj).toBeTruthy();
      expect(m.assets.background).toBeTruthy();
      expect(Array.isArray(m.mainAreaPoints)).toBe(true);
      expect(m.locations[0].id).toBe("main_area");
    }
  });

  it("WX-MAP-AC-016⑤：buildGlobalMapDesign 确定性", () => {
    const a = buildGlobalMapDesign(bp);
    const b = buildGlobalMapDesign(bp);
    expect(JSON.stringify(a.mapGraph)).toBe(JSON.stringify(b.mapGraph));
    expect(JSON.stringify(a.maps.map((m: any) => m.subColl))).toBe(JSON.stringify(b.maps.map((m: any) => m.subColl)));
  });
});
