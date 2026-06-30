import { describe, it, expect } from "vitest";
// 全局地形掩码层（WX-GEN-REQ-013）——连续世界坐标的不规则、跨 tile 地形（河/湖/林/花/农/石）。
// 纯逻辑（无 sharp / 无出图 / 无网络 / 无挂钟 / 无 Math.random）。见 generators/map/src/grid-terrain.mjs。
import { valueNoise, fbm, paintTerrain, clearAroundRoads } from "../generators/map/src/grid-terrain.mjs";
import { T } from "../generators/map/src/grid-content.mjs";

const N = 3;
const BLK = 64;
const WORLD = N * BLK; // 192

// 示例 POI（偏心、跨 tile、含自然类 kind → 触发各地形）。pois[0] 为 core（河弯途经）。
const POIS = [
  { id: "poi0", x: 70, y: 64, kind: "market", priority: 3 },
  { id: "poi1", x: 30, y: 30, kind: "garden", priority: 2 },        // flower
  { id: "poi2", x: 150, y: 40, kind: "bamboo_grove", priority: 2 }, // forest
  { id: "poi3", x: 40, y: 150, kind: "orchard", priority: 1 },      // farm
  { id: "poi4", x: 158, y: 158, kind: "rockery_hill", priority: 1 },// rock
  { id: "poi5", x: 100, y: 110, kind: "village", priority: 1 },     // farm
];

function freshGrid() {
  return Array.from({ length: WORLD }, () => new Array(WORLD).fill(T.GRASS));
}
function paint(grid: number[][]) {
  return paintTerrain(grid, { n: N, blk: BLK, seed: 424242, pois: POIS });
}

describe("grid-terrain 全局地形层（WX-GEN-REQ-013）", () => {
  it("valueNoise / fbm 确定性且落在 [0,1)", () => {
    for (const [x, y, s] of [[3.5, 7.2, 1], [40.1, 99.9, 7], [0, 0, 0], [191.4, 12.6, 99]]) {
      const a = valueNoise(x, y, s), b = valueNoise(x, y, s);
      expect(a).toBe(b); // 同输入同字节
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(1);
      const fa = fbm(x, y, s, 4), fb = fbm(x, y, s, 4);
      expect(fa).toBe(fb);
      expect(fa).toBeGreaterThanOrEqual(0);
      expect(fa).toBeLessThan(1);
    }
    // 不同坐标产生不同值（非常数函数）。
    expect(valueNoise(3, 3, 1)).not.toBe(valueNoise(50, 90, 1));
  });

  it("paintTerrain 确定性：两次新网格 → 逐字节一致", () => {
    const g1 = freshGrid(); paint(g1);
    const g2 = freshGrid(); paint(g2);
    expect(JSON.stringify(g1)).toBe(JSON.stringify(g2));
  });

  it("只覆写草地：返回的 blocked/water 对应阻挡/水格，且至少刷出河+湖(水)与陆地地形", () => {
    const grid = freshGrid();
    const { blocked, water, info } = paint(grid);
    expect(water.size).toBeGreaterThan(0);   // 河 + 湖
    expect(blocked.size).toBeGreaterThanOrEqual(water.size); // 水属于阻挡
    // water 索引确实是 WATER。
    for (const idx of water) {
      const x = idx % WORLD, y = Math.floor(idx / WORLD);
      expect(grid[y][x]).toBe(T.WATER);
    }
    // blocked 索引确实是阻挡型地形之一。
    for (const idx of blocked) {
      const x = idx % WORLD, y = Math.floor(idx / WORLD);
      expect([T.WATER, T.TREE, T.ROCK]).toContain(grid[y][x]);
    }
    // 陆地自然地形也刷了（林/花/农/石总计 > 0）。
    expect(info.forest + info.flower + info.farm + info.rock).toBeGreaterThan(0);
  });

  it("地形跨 tile 边界：水在内部边界线两侧都出现（去棋盘化）", () => {
    const grid = freshGrid();
    paint(grid);
    // 检查所有内部水平/垂直边界，是否存在水在边界两侧相邻列/行都有的情况。
    const boundaries = [BLK, 2 * BLK]; // x=64,128 / y=64,128
    let crossed = false;
    // 垂直边界 x=b：左列 b-1、右列 b。
    for (const b of boundaries) {
      for (let y = 0; y < WORLD && !crossed; y++) {
        if (grid[y][b - 1] === T.WATER && grid[y][b] === T.WATER) crossed = true;
      }
    }
    // 水平边界 y=b：上行 b-1、下行 b。
    for (const b of boundaries) {
      for (let x = 0; x < WORLD && !crossed; x++) {
        if (grid[b - 1][x] === T.WATER && grid[b][x] === T.WATER) crossed = true;
      }
    }
    expect(crossed).toBe(true);
  });

  it("地形掩码非 tile 矩形：某 tile 内的某地形单元集合不是恰好填满的轴对齐矩形（不规则）", () => {
    const grid = freshGrid();
    paint(grid);
    // 任取每个 tile，统计其中水格；若该 tile 水格 bbox 面积 > 水格数（即有空洞/不规则），即证明非矩形。
    let irregularFound = false;
    for (let tr = 0; tr < N && !irregularFound; tr++) {
      for (let tc = 0; tc < N && !irregularFound; tc++) {
        const ox = tc * BLK, oy = tr * BLK;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, count = 0;
        for (let y = 0; y < BLK; y++) for (let x = 0; x < BLK; x++) {
          if (grid[oy + y][ox + x] === T.WATER) {
            count++;
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
          }
        }
        if (count >= 6) {
          const bbox = (maxX - minX + 1) * (maxY - minY + 1);
          if (bbox > count) irregularFound = true; // 有空洞 → 非满矩形 → 不规则
        }
      }
    }
    expect(irregularFound).toBe(true);
  });

  it("湖心不在世界正中（偏心）", () => {
    const grid = freshGrid();
    const { info } = paint(grid);
    expect(info.lakeCenters.length).toBeGreaterThan(0);
    const c = info.lakeCenters[0];
    const cx = WORLD / 2, cy = WORLD / 2;
    const d = Math.hypot(c.x - cx, c.y - cy);
    expect(d).toBeGreaterThan(BLK * 0.5); // 明显偏离正中
  });

  it("KEEP-CLEAR：每个 POI 中心附近保留草地（不被地形掩埋）", () => {
    const grid = freshGrid();
    paint(grid);
    for (const p of POIS) {
      expect(grid[p.y][p.x]).toBe(T.GRASS); // POI 正中心仍是草
    }
  });

  it("clearAroundRoads：清除采样点旁的阻挡地形(树/石)，但从不动水", () => {
    const grid = freshGrid();
    // 人造场景：一段路心采样，旁边放树、石、水。
    grid[50][50] = T.TREE;
    grid[50][51] = T.ROCK;
    grid[50][52] = T.WATER;
    const roadCenters = [{ pts: [{ x: 50, y: 50 }], half: 0 }];
    const cleared = clearAroundRoads(grid, roadCenters, { clearance: 2 });
    expect(grid[50][50]).toBe(T.GRASS); // 树被清
    expect(grid[50][51]).toBe(T.GRASS); // 石被清
    expect(grid[50][52]).toBe(T.WATER); // 水不动（留给桥）
    expect(cleared).toBe(2);
  });

  it("clearAroundRoads：地形阻挡在真实道路心两侧被拓宽（不被挤成 1 宽峡谷）", () => {
    const grid = freshGrid();
    paint(grid);
    // 用一条横穿世界的直路心，clearance=2 → 路心两侧应无 TREE/ROCK。
    const pts = [];
    for (let x = 0; x < WORLD; x++) pts.push({ x, y: 96 });
    const roadCenters = [{ pts, half: 3 }];
    clearAroundRoads(grid, roadCenters, { clearance: 2 });
    let blockingNearCenter = 0;
    for (let x = 0; x < WORLD; x++) {
      for (let dy = -5; dy <= 5; dy++) {
        const v = grid[96 + dy][x];
        if (v === T.TREE || v === T.ROCK) blockingNearCenter++;
      }
    }
    // half(3)+clearance(2)=5 → ±5 内树/石应被清空。
    expect(blockingNearCenter).toBe(0);
  });
});
