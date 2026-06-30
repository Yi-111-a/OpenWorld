import { describe, it, expect } from "vitest";
// 富集内容层 schema / 预算 / 补全 / 确定性（WX-GEN-REQ-009）。纯逻辑，无 sharp / 无出图。
import {
  CONTENT_BUDGETS_V2, KIND_ALIAS, normalizeTileContent, validateContentBudget,
  completeMissingContentDeterministically, buildGridLayout,
} from "../generators/map/src/grid-world.mjs";
import { CONTENT_BUDGETS, KINDS } from "../generators/map/src/grid-content.mjs";

const RICH = {
  worldName: "汴京", cells: [
    { row: 0, col: 0, kind: "temple", connects: ["E", "S"] },
    { row: 0, col: 1, kind: "market", connects: ["W", "E", "S"] },
    { row: 0, col: 2, kind: "commercial", connects: ["W", "S"] },
    { row: 1, col: 0, kind: "garden", connects: ["N", "E", "S"] },
    { row: 1, col: 1, kind: "market", connects: ["N", "S", "E", "W"] },
    { row: 1, col: 2, kind: "workshop", connects: ["N", "W", "S"] },
    { row: 2, col: 0, kind: "port", connects: ["N", "E"] },
    { row: 2, col: 1, kind: "residential", connects: ["N", "W", "E"] },
    { row: 2, col: 2, kind: "palace", connects: ["N", "W"] },
  ],
};

describe("grid 富集内容 schema/预算/补全（WX-GEN-REQ-009）", () => {
  it("CONTENT_BUDGETS_V2 覆盖 12 种功能 kind；KIND_ALIAS 映射全部 8 种旧 kind", () => {
    for (const k of ["market", "commercial", "residential", "courtyard", "village", "workshop", "palace", "temple", "port", "farm", "garden", "wilderness"]) {
      expect(CONTENT_BUDGETS_V2[k], k).toBeDefined();
    }
    for (const legacy of KINDS) {
      expect(CONTENT_BUDGETS_V2[KIND_ALIAS[legacy]], legacy).toBeDefined();
    }
  });

  it("旧 CONTENT_BUDGETS（8 键）保持不变（守既有 grid-content 测试）", () => {
    expect(Object.keys(CONTENT_BUDGETS).sort()).toEqual([...KINDS].sort());
    expect(CONTENT_BUDGETS.courtyard_building).toEqual({ buildings: [2, 3], structures: [0, 1], stalls: [1, 2], props: [5, 8] });
  });

  it("normalizeTileContent：旧 connects 数组 → 方向数组；缺失结构按预算补齐；确定性", () => {
    const a = normalizeTileContent({ row: 0, col: 1, kind: "market", connects: ["W", "E"] }, 7);
    expect([...a.connects].sort()).toEqual(["E", "W"]); // 方向集合（顺序无关）
    expect(a.buildings.length).toBeGreaterThan(0);
    expect(a.stalls.length).toBeGreaterThanOrEqual(CONTENT_BUDGETS_V2.market.stalls[0]);
    // 富对象 connects 亦可。
    const b = normalizeTileContent({ row: 0, col: 1, kind: "market", connects: { W: { type: "road", widthCells: 5 }, E: { type: "road", widthCells: 5 } } }, 7);
    expect(b.connects.sort()).toEqual(["E", "W"]);
    expect(b.widthCells.W).toBe(5);
    // 确定性：同输入 → 深相等。
    const a2 = normalizeTileContent({ row: 0, col: 1, kind: "market", connects: ["W", "E"] }, 7);
    expect(JSON.stringify(a)).toBe(JSON.stringify(a2));
  });

  it("建成区保底：normalizeTileContent 给 built-up kind 至少 1 座 large + 1 座可见内饰", () => {
    for (const kind of ["market", "residential", "workshop", "palace", "temple", "port", "commercial"]) {
      const t = normalizeTileContent({ row: 1, col: 1, kind, connects: ["N", "S"] }, 3);
      expect(t.buildings.some((b: any) => b.sizeClass === "large"), `${kind} large`).toBe(true);
      expect(t.buildings.some((b: any) => b.interiorVisible), `${kind} interior`).toBe(true);
    }
  });

  it("completeMissingContentDeterministically：空/偷懒 design → 每格达预算（validateContentBudget ok）", () => {
    const lazy = { cells: RICH.cells.map((c) => ({ row: c.row, col: c.col, kind: c.kind, connects: c.connects })) };
    const done = completeMissingContentDeterministically(lazy, 42);
    for (const cell of done.cells) {
      const v = validateContentBudget(cell as any);
      expect(v.ok, `(${(cell as any).row},${(cell as any).col})[${(cell as any).kind}] ${v.issues.join(",")}`).toBe(true);
    }
  });

  it("确定性：同 design+seed → buildGridLayout(rich) 逐字节一致", () => {
    const a = buildGridLayout(RICH, { rich: true, seed: 271828 });
    const b = buildGridLayout(RICH, { rich: true, seed: 271828 });
    expect(JSON.stringify(a.grid)).toBe(JSON.stringify(b.grid));
    expect(JSON.stringify(a.plans)).toBe(JSON.stringify(b.plans));
    expect(a.portals).toEqual(b.portals);
  });
});
