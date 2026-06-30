import { describe, it, expect } from "vitest";
// 九宫格「内容层」—— 区域内容预算 + 富集确定性布局 + 内容密度校验（WX-GEN-REQ-007 / 008）。
// 纯逻辑（无 sharp / 无出图 / 无网络）。见 spec/011、generators/map/src/grid-content.mjs。
import { buildGridLayout } from "../generators/map/src/grid-world.mjs";
import {
  CONTENT_BUDGETS,
  planCellContent,
  validateContentDensity,
  T,
  WALKABLE,
} from "../generators/map/src/grid-content.mjs";

// 全连通的 3×3 富集设计（八种 kind 全覆盖、双向 connects）。
const DESIGN = {
  worldName: "大观园",
  cells: [
    { row: 0, col: 0, kind: "orchard", connects: ["E", "S"] },
    { row: 0, col: 1, kind: "plaza_pavilion", connects: ["W", "E", "S"] },
    { row: 0, col: 2, kind: "courtyard_building", connects: ["W", "S"] },
    { row: 1, col: 0, kind: "rockery_hill", connects: ["N", "E", "S"] },
    { row: 1, col: 1, kind: "water_feature", connects: ["N", "S", "E", "W"] },
    { row: 1, col: 2, kind: "courtyard_building", connects: ["N", "W", "S"] },
    { row: 2, col: 0, kind: "flower_garden", connects: ["N", "E"] },
    { row: 2, col: 1, kind: "path_garden", connects: ["N", "W", "E"] },
    { row: 2, col: 2, kind: "bamboo_grove", connects: ["N", "W"] },
  ],
};

describe("grid-content 内容层（WX-GEN-REQ-007/008）", () => {
  it("新增 tile：STALL 可走、PROP 阻挡（语义正确）", () => {
    expect(T.STALL).toBe(9);
    expect(T.PROP).toBe(10);
    expect(WALKABLE.has(T.STALL)).toBe(true); // 摊位可贴近交易
    expect(WALKABLE.has(T.PROP)).toBe(false); // 推车/木桶阻挡
  });

  it("WX-GEN-AC-007①：同 design → buildGridLayout 逐字节一致（确定性）", () => {
    const a = buildGridLayout(DESIGN);
    const b = buildGridLayout(DESIGN);
    expect(JSON.stringify(a.grid)).toBe(JSON.stringify(b.grid));
    expect(a.portals).toEqual(b.portals);
    expect(JSON.stringify(a.plans)).toBe(JSON.stringify(b.plans));
  });

  it("WX-GEN-AC-007②：每格离散内容数量落在该 kind 预算 [min,max] 内", () => {
    const L = buildGridLayout(DESIGN);
    for (const plan of L.plans) {
      const cell = DESIGN.cells.find((c) => c.row === plan.row && c.col === plan.col)!;
      const budget = CONTENT_BUDGETS[cell.kind as keyof typeof CONTENT_BUDGETS];
      for (const cat of ["buildings", "structures", "stalls", "props"] as const) {
        const [min, max] = budget[cat];
        expect(plan.counts[cat], `(${plan.row},${plan.col})[${cell.kind}].${cat}`).toBeGreaterThanOrEqual(min);
        expect(plan.counts[cat], `(${plan.row},${plan.col})[${cell.kind}].${cat}`).toBeLessThanOrEqual(max);
      }
    }
  });

  it("WX-GEN-AC-007②/008①：无空地格 + 子区填充达标 + 覆盖率在区间（ok=true）", () => {
    const L = buildGridLayout(DESIGN);
    const v = validateContentDensity(L);
    expect(v.ok, v.issues.join("\n")).toBe(true);
    for (const p of v.perCell) {
      expect(p.filledSubregions, `(${p.id}) 填充子区`).toBeGreaterThanOrEqual(10);
      expect(p.coverage, `(${p.id}) 覆盖率`).toBeGreaterThanOrEqual(0.06);
      expect(p.coverage, `(${p.id}) 覆盖率`).toBeLessThanOrEqual(0.92);
    }
  });

  it("WX-GEN-AC-007③：每格从格心可走到达其所有连通边中点（主路不被堵）", () => {
    const L = buildGridLayout(DESIGN);
    const v = validateContentDensity(L);
    for (const p of v.perCell) {
      for (const [dir, ok] of Object.entries(p.reachableEdges)) {
        expect(ok, `(${p.id}) 边 ${dir} 不可达`).toBe(true);
      }
    }
  });

  it("planCellContent 纯函数：anchors 数 = 建筑+结构+摊位（互动元数据齐备）", () => {
    for (const cell of DESIGN.cells) {
      const plan = planCellContent(cell as any);
      const expected = plan.counts.buildings + plan.counts.structures + plan.counts.stalls;
      expect(plan.anchors.length, `(${cell.row},${cell.col})`).toBe(expected);
    }
  });

  it("WX-GEN-AC-008②：负向——存在纯空地格 → 校验判失败并指名该格", () => {
    const blk = 64;
    const grid = Array.from({ length: blk }, () => new Array(blk).fill(T.GRASS));
    const layout = { blk, grid, cells: [{ row: 0, col: 0, kind: "orchard", connects: [] }] };
    const v = validateContentDensity(layout as any);
    expect(v.ok).toBe(false);
    expect(v.issues.join(" ")).toContain("(0,0)");
    expect(v.perCell[0].coverage).toBe(0);
  });

  it("WX-GEN-AC-008③：负向——格心到不了某连通边 → reachableEdges 标记不可达、ok=false", () => {
    const blk = 8, HALF = blk >> 1;
    // 全可走草地，但 y=1 整行 WALL 把北边出口与格心隔断。
    const grid = Array.from({ length: blk }, () => new Array(blk).fill(T.GRASS));
    for (let x = 0; x < blk; x++) grid[1][x] = T.WALL;
    const layout = { blk, grid, cells: [{ row: 0, col: 0, kind: "path_garden", connects: ["N"] }] };
    const v = validateContentDensity(layout as any);
    expect(v.perCell[0].reachableEdges.N).toBe(false);
    expect(v.ok).toBe(false);
  });
});
