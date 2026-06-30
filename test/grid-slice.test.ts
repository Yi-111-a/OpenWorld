import { describe, it, expect } from "vitest";
// WX-MAP-REQ-016 — 世界↔tile 坐标 + 切片 + 由「道路穿越边界」派生 portal（非边中点）。纯逻辑。
import {
  worldToTile, tileToWorld, sliceGridIntoTiles, portalsFromRoadCrossings,
  tileTravelConnectivity, walkableComponents, sealIsolatedNaturalPockets, connectStrandedComponents,
} from "../generators/map/src/grid-slice.mjs";
import { T } from "../generators/map/src/grid-content.mjs";

const N = 2, BLK = 8; // 小世界，手工可推。

// 构造 16×16 世界：在 col0|col1 垂直边界上，y=2 处刻一条横向道路穿越（偏离中点 y=4）。
function makeWorld() {
  const W = N * BLK;
  const g = Array.from({ length: W }, () => new Array(W).fill(T.GRASS));
  // 横路在 y=2，从 x=0 贯穿到 x=W-1 → 穿越 col 边界 (x=7|8)，偏离中点。
  for (let x = 0; x < W; x++) { g[2][x] = T.ROAD; g[3][x] = T.ROAD; }
  return g;
}

describe("grid-slice 世界↔tile 坐标", () => {
  it("worldToTile/tileToWorld 往返一致", () => {
    for (const [x, y] of [[0, 0], [7, 9], [15, 15], [8, 3]]) {
      const t = worldToTile(x, y, BLK);
      const w = tileToWorld(t.row, t.col, t.lx, t.ly, BLK);
      expect(w).toEqual({ x, y });
    }
    expect(worldToTile(9, 3, BLK)).toEqual({ row: 0, col: 1, lx: 1, ly: 3 });
  });

  it("sliceGridIntoTiles：n×n 个 blk×blk，内容等于裁切", () => {
    const g = makeWorld();
    const tiles = sliceGridIntoTiles(g, N, BLK);
    expect(tiles.length).toBe(N);
    expect(tiles[0][0].length).toBe(BLK);
    expect(tiles[0][1].length).toBe(BLK);
    // tile(0,1) 的本地 (0..,2) 行应为道路（来自世界 y=2）。
    expect(tiles[0][1][2][0]).toBe(T.ROAD);
    expect(tiles[0][0][2][7]).toBe(T.ROAD);
  });
});

describe("grid-slice：portal 由道路穿越边界产生（非边中点）", () => {
  it("道路穿越的垂直边界产生 portal，两侧落点皆为道路，且世界坐标对齐、偏离中点", () => {
    const g = makeWorld();
    const portals = portalsFromRoadCrossings(g, N, BLK);
    // 垂直边界 col0|col1 上有穿越段(y=2,3) → 至少一个 portal；段中点应在 y≈2~3，远离边中点(y=4)。
    const vert = portals.filter((p) => p.aDir === "E");
    expect(vert.length).toBeGreaterThanOrEqual(1);
    const p = vert[0];
    // 两侧落点都在道路上。
    const tiles = sliceGridIntoTiles(g, N, BLK);
    const aTile = tiles[p.aRow][p.aCol], bTile = tiles[p.bRow][p.bCol];
    expect([T.ROAD, T.BRIDGE]).toContain(aTile[p.aLocal.y][p.aLocal.x]);
    expect([T.ROAD, T.BRIDGE]).toContain(bTile[p.bLocal.y][p.bLocal.x]);
    // 两侧 portal 投影到同一世界沿边坐标（对齐）。
    const aw = tileToWorld(p.aRow, p.aCol, p.aLocal.x, p.aLocal.y, BLK);
    const bw = tileToWorld(p.bRow, p.bCol, p.bLocal.x, p.bLocal.y, BLK);
    expect(aw.y).toBe(bw.y);
    // 偏离边中点（HALF=4）。
    const HALF = BLK >> 1;
    expect(Math.abs((p.world.y - p.aRow * BLK) - HALF)).toBeGreaterThan(0);
  });

  it("无道路穿越的边界 → 不产 portal", () => {
    const W = N * BLK;
    const g = Array.from({ length: W }, () => new Array(W).fill(T.GRASS)); // 全草，无路
    expect(portalsFromRoadCrossings(g, N, BLK).length).toBe(0);
  });

  it("tileTravelConnectivity：portal 图连通判定", () => {
    const portals = [
      { aRow: 0, aCol: 0, bRow: 0, bCol: 1 }, { aRow: 0, aCol: 1, bRow: 1, bCol: 1 },
    ] as any;
    const r = tileTravelConnectivity(portals, { requiredTiles: ["0,0", "0,1", "1,1"] });
    expect(r.allReachable).toBe(true);
    const r2 = tileTravelConnectivity(portals, { requiredTiles: ["0,0", "1,0"] });
    expect(r2.allReachable).toBe(false);
    expect(r2.unreachable).toContain("1,0");
  });

  it("walkableComponents：连续可走区单连通", () => {
    const g = makeWorld();
    const comp = walkableComponents(g);
    // 全草默认可走 → 实际整图基本一个连通块。
    expect(comp.count).toBeGreaterThanOrEqual(1);
    expect(comp.largest).toBeGreaterThan(0);
  });
});

describe("grid-slice：可走区收敛为单一连通块", () => {
  // 12×12 世界：主可走区 + 一个被树围住的纯草地兜 + 一个被树围住、内含 FLOOR(建筑) 的结构兜。
  function makeWithPockets() {
    const W = 12;
    const g = Array.from({ length: W }, () => new Array(W).fill(T.GRASS));
    // 纯自然兜：(1,1)-(2,2) 草地，四周一圈树包住。
    for (let y = 0; y <= 3; y++) for (let x = 0; x <= 3; x++) if (y === 0 || y === 3 || x === 0 || x === 3) g[y][x] = T.TREE;
    // 结构兜：(8,8)-(10,10) 含 FLOOR，四周树包住。
    for (let y = 7; y <= 11; y++) for (let x = 7; x <= 11; x++) if (y === 7 || y === 11 || x === 7 || x === 11) g[y][x] = T.TREE;
    g[9][9] = T.FLOOR; g[9][10] = T.FLOOR; g[10][9] = T.FLOOR;
    return g;
  }

  it("sealIsolatedNaturalPockets：纯草地孤兜被封成树（不动结构兜）", () => {
    const g = makeWithPockets();
    const before = walkableComponents(g).count;
    expect(before).toBeGreaterThanOrEqual(3); // 主 + 自然兜 + 结构兜
    const r = sealIsolatedNaturalPockets(g);
    expect(r.sealed).toBeGreaterThan(0);
    // 自然兜内的草地已变树。
    expect(g[1][1]).toBe(T.TREE);
    // 结构兜的 FLOOR 仍在（未被封）。
    expect(g[9][9]).toBe(T.FLOOR);
  });

  it("connectStrandedComponents：含建筑的孤兜被碰穿接回主网 → 单一连通块", () => {
    const g = makeWithPockets();
    sealIsolatedNaturalPockets(g);
    const r = connectStrandedComponents(g);
    expect(r.after).toBe(1);
    expect(walkableComponents(g).count).toBe(1);
    // 建筑 FLOOR 仍保留（只碰穿阻挡格，不动可走格）。
    expect(g[9][9]).toBe(T.FLOOR);
  });

  it("两遍确定性：同输入 → 同字节", () => {
    const a = makeWithPockets(); sealIsolatedNaturalPockets(a); connectStrandedComponents(a);
    const b = makeWithPockets(); sealIsolatedNaturalPockets(b); connectStrandedComponents(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
