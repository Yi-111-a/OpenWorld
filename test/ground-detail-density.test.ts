import { describe, it, expect } from "vitest";
// 地面装饰密度场（WX-GEN-REQ-014）——纯逻辑（无 sharp / 无出图 / 无网络 / 无挂钟 / 无 Math.random）。
// 见 generators/map/src/ground-detail-density.mjs。
import { computeGroundDetailDensity } from "../generators/map/src/ground-detail-density.mjs";
import { T } from "../generators/map/src/grid-content.mjs";

const BLK = 32;
const N = 2;
const WORLD = N * BLK; // 64

/**
 * 手搭一个最小 bp-shaped fixture（不需要真实 buildGlobalWorldBlueprint）：
 *   - 世界 64x64，分 2x2 tile（各 32x32）。
 *   - 一条横穿世界中部（y=31..32）的 ROAD。
 *   - tile(0,0) 左上角一块 TREE（深林角落，远离道路）。
 *   - tile(1,1) 标记 kind="garden"（花园 tile，其余留作开阔 GRASS）。
 *   - 其余全部 GRASS（开阔草地）。
 */
function buildFixture() {
  const grid: number[][] = Array.from({ length: WORLD }, () => new Array(WORLD).fill(T.GRASS));
  // 横向道路贯穿，宽 2（y=31,32）。
  for (let x = 0; x < WORLD; x++) { grid[31][x] = T.ROAD; grid[32][x] = T.ROAD; }
  // 左上角一块远离道路的深林（tile 0,0 的左上 10x10，y:0..9,x:0..9 —— 离道路 y=31 至少 21 格，超出 MAX_RADIUS=12）。
  for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) grid[y][x] = T.TREE;

  const tiles = Array.from({ length: N }, (_, r) =>
    Array.from({ length: N }, (_, c) => ({ row: r, col: c, kind: "wilderness" }))
  );
  tiles[1][1].kind = "garden"; // 花园 tile（右下）

  return { n: N, blk: BLK, gridW: WORLD, gridH: WORLD, grid, tiles };
}

describe("ground-detail-density 地面装饰密度场（WX-GEN-REQ-014）", () => {
  const bp = buildFixture();

  it("(a) 紧贴道路的格子 → 低密度（< 0.3）", () => {
    const d = computeGroundDetailDensity(bp);
    // y=31/32 本身是道路（钳为 0），检查紧邻道路 1-2 格外的草地。
    expect(d.densityAt(40, 30)).toBeLessThan(0.3);
    expect(d.densityAt(40, 33)).toBeLessThan(0.3);
    expect(d.densityAt(40, 31)).toBe(0); // 道路格自身 = 0
  });

  it("(b) 远离道路的深林格子 → 高密度（> 0.6）", () => {
    const d = computeGroundDetailDensity(bp);
    // 林块中心 (5,5)，离道路(y=31/32)约 26 格，远超 MAX_RADIUS=12 → 视为深林腹地。
    expect(d.densityAt(5, 5)).toBeGreaterThan(0.6);
  });

  it("(c) 远离一切的开阔草地 → 中等偏低区间，明显高于路边低值、明显低于深林高值", () => {
    const d = computeGroundDetailDensity(bp);
    // tile(0,1) 右上区域，远离道路(y=31/32)与林块(x<10,y<10)：例如 (50, 5)。
    const openGrass = d.densityAt(50, 5);
    const roadAdjacent = d.densityAt(40, 30);
    const deepForest = d.densityAt(5, 5);
    expect(openGrass).toBeGreaterThan(0.2);
    expect(openGrass).toBeLessThan(0.5);
    expect(openGrass).toBeGreaterThan(roadAdjacent);
    expect(openGrass).toBeLessThan(deepForest);
  });

  it("(d) 花园 tile 的 organized 标记为 true，且标签为 medium-high 或 high", () => {
    const d = computeGroundDetailDensity(bp);
    expect(d.perTileOrganized["1,1"]).toBe(true);
    expect(["medium-high", "high"]).toContain(d.perTileLabel["1,1"]);
    // 非花园 tile 不应被标记为 organized。
    expect(d.perTileOrganized["0,0"]).toBe(false);
    expect(d.perTileOrganized["0,1"]).toBe(false);
  });

  it("(e) 确定性：同输入两次计算 → density grid 与 label 逐字节一致", () => {
    const bpA = buildFixture();
    const bpB = buildFixture();
    const dA = computeGroundDetailDensity(bpA);
    const dB = computeGroundDetailDensity(bpB);
    expect(Array.from(dA.grid)).toEqual(Array.from(dB.grid));
    expect(dA.perTileLabel).toEqual(dB.perTileLabel);
    expect(dA.perTileOrganized).toEqual(dB.perTileOrganized);

    // 同一个实例上重复调用 describeTile 也应稳定。
    expect(dA.describeTile(0, 0)).toBe(dA.describeTile(0, 0));
  });

  it("(f) describeTile 对所有 (row,col) 返回非空中文字符串，且不同标签产生不同文本", () => {
    const d = computeGroundDetailDensity(bp);
    const seen = new Set<string>();
    for (let r = 0; r < bp.n; r++) {
      for (let c = 0; c < bp.n; c++) {
        const s = d.describeTile(r, c);
        expect(s.length).toBeGreaterThan(0);
        expect(s).toMatch(/[一-龥]/); // 含中文字符
        seen.add(s);
      }
    }
    // 4 个 tile 里至少林/草/园三种不同风味的 tile，文本不应全部相同。
    expect(seen.size).toBeGreaterThan(1);

    // 额外用不同标签直接比对文本差异（low vs high vs medium-high organized）。
    const lowText = d.describeTile(0, 0); // wilderness tile 含深林角落+道路，中心点落在道路附近 → 应更偏低/整洁
    const gardenText = d.describeTile(1, 1);
    expect(lowText).not.toBe(gardenText);
  });

  it("跨越更大世界（3x3, blk=32）依然确定性且不抛错（性能/边界 sanity）", () => {
    const n3 = 3, blk3 = 32, world3 = n3 * blk3;
    const grid3: number[][] = Array.from({ length: world3 }, () => new Array(world3).fill(T.GRASS));
    for (let x = 0; x < world3; x++) grid3[47][x] = T.ROAD;
    for (let y = 40; y < 50; y++) for (let x = 40; x < 50; x++) grid3[y][x] = T.FLOOR; // 一栋"建筑"
    const tiles3 = Array.from({ length: n3 }, (_, r) => Array.from({ length: n3 }, (_, c) => ({ row: r, col: c, kind: "wilderness" })));
    const bp3 = { n: n3, blk: blk3, gridW: world3, gridH: world3, grid: grid3, tiles: tiles3 };
    const d1 = computeGroundDetailDensity(bp3);
    const d2 = computeGroundDetailDensity(bp3);
    expect(Array.from(d1.grid)).toEqual(Array.from(d2.grid));
    expect(d1.grid.length).toBe(world3 * world3);
  });
});
