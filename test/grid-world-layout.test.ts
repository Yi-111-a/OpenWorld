import { describe, it, expect } from "vitest";
// 富集布局 / 切顶内饰 / 可达性 / 评分 / 回退（WX-GEN-REQ-010）。纯逻辑，无 sharp / 无出图。
import {
  normalizeTileContent, buildTileContentLayout, scoreTilePlayability, scoreWorldPlayability,
  buildGridLayout, placeInterior, buildingSizeForPreset, validateEntrance, footprintOf, SCALE,
} from "../generators/map/src/grid-world.mjs";
import { T, spokeCells, SOLID_FURNITURE } from "../generators/map/src/grid-content.mjs";

const layoutOf = (cell: any, seed = 9) => buildTileContentLayout(normalizeTileContent(cell, seed), { blk: 64, seed });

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

describe("grid 富集布局/内饰/评分（WX-GEN-REQ-010）", () => {
  it("buildTileContentLayout 确定性：同输入 → items/anchors 逐字节一致", () => {
    const a = layoutOf({ row: 1, col: 1, kind: "market", connects: ["N", "S", "E", "W"] });
    const b = layoutOf({ row: 1, col: 1, kind: "market", connects: ["N", "S", "E", "W"] });
    expect(JSON.stringify(a.items)).toBe(JSON.stringify(b.items));
    expect(JSON.stringify(a.interactionAnchors)).toBe(JSON.stringify(b.interactionAnchors));
  });

  it("设计中的建筑全部进入布局（无 MISSING_DESIGNED_BUILDING）", () => {
    const cell = {
      row: 0, col: 0, kind: "market", connects: ["E", "S"],
      buildings: [
        { id: "inn1", type: "inn", sizeClass: "large", interiorVisible: true, interiorPreset: "inn_lobby" },
        { id: "shop1", type: "shop", sizeClass: "medium", interiorVisible: true, interiorPreset: "shop_general" },
      ],
    };
    const L = layoutOf(cell);
    const placed = new Set(L.items.filter((it: any) => it.kind === "building").map((it: any) => it.meta.id));
    expect(placed.has("inn1")).toBe(true);
    expect(placed.has("shop1")).toBe(true);
    expect(L.ok).toBe(true);
  });

  it("建筑尺寸由内容反推：紧凑实用房屋(≥8×7、非小图标、非巨型空盒)；built-up 至少 1 座 large", () => {
    for (const cell of RICH.cells) {
      const L = layoutOf(cell);
      for (const it of L.items.filter((x: any) => x.kind === "building")) {
        expect(it.w, `(${cell.row},${cell.col}) w`).toBeGreaterThanOrEqual(8);
        expect(it.h, `(${cell.row},${cell.col}) h`).toBeGreaterThanOrEqual(7);
        expect(it.w, `(${cell.row},${cell.col}) w 非巨盒`).toBeLessThanOrEqual(18);
        expect(it.h, `(${cell.row},${cell.col}) h 非巨盒`).toBeLessThanOrEqual(18);
      }
      if (["market", "commercial", "residential", "workshop", "palace", "temple", "port"].includes(cell.kind)) {
        expect(L.counts.largeBuildings, `(${cell.row},${cell.col}) large`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("尺寸=内容：house_basic 紧凑(≤12)、inn_lobby 因家具多而更大；活动区≥4×4", () => {
    const house = buildingSizeForPreset("house_basic", "small", 3);
    const inn = buildingSizeForPreset("inn_lobby", "large", 3);
    expect(house.w).toBeLessThanOrEqual(12);
    expect(inn.w * inn.h).toBeGreaterThan(house.w * house.h); // 客栈更大
    expect(house.activity.w).toBeGreaterThanOrEqual(SCALE.ACTIVITY_MIN);
    expect(inn.activity.w).toBeGreaterThan(house.activity.w); // 大建筑活动区更大
  });

  it("家具多格占地(相对角色)：床/柜台/炉多格，1×1 仅极小件；solid 入碰撞", () => {
    expect(footprintOf(T.BED).w * footprintOf(T.BED).h).toBeGreaterThan(1); // 床非 1×1
    expect(footprintOf(T.COUNTER).w).toBeGreaterThanOrEqual(2);
    expect(footprintOf(T.FORGE).w * footprintOf(T.FORGE).h).toBeGreaterThanOrEqual(4);
    // 切顶内饰：家具用多格 footprint 渲染。
    const s = buildingSizeForPreset("blacksmith", "large", 3);
    const r = placeInterior("blacksmith", { w: s.w, h: s.h, sizeClass: "large" }, "S", 3);
    expect(r.ok).toBe(true);
    const forge = r.placements.find((p: any) => p.tile === T.FORGE);
    expect(forge.w * forge.h).toBeGreaterThanOrEqual(4); // 炉占 ≥2×2
    expect(SOLID_FURNITURE.has(forge.tile)).toBe(true);
  });

  it("房间是可玩空间：活动区从门可达 + 每件必备家具有可走站位（非空盒）", () => {
    for (const preset of ["house_basic", "shop_general", "blacksmith", "inn_lobby", "warehouse"]) {
      for (const sc of ["small", "medium", "large"]) {
        const s = buildingSizeForPreset(preset, sc, 3);
        for (const door of ["N", "S", "E", "W"]) {
          const r = placeInterior(preset, { w: s.w, h: s.h, sizeClass: sc }, door, 3);
          expect(r.ok, `${preset}/${sc} door${door}`).toBe(true);
          expect(r.activityCells.length, `${preset} 活动区`).toBeGreaterThanOrEqual(SCALE.ACTIVITY_MIN * SCALE.ACTIVITY_MIN - 4);
          // 站位均落在非阻挡家具上（可走）。
          for (const st of r.standCells) {
            const onSolid = r.placements.some((p: any) => p.solid && st.x >= p.x && st.x < p.x + p.w && st.y >= p.y && st.y < p.y + p.h);
            expect(onSolid, `${preset} 站位落在实体家具上`).toBe(false);
          }
        }
      }
    }
  });

  it("入口：门跨度=DOOR_WIDTH；validateEntrance 拦截内饰不成立的建筑", () => {
    const L = buildTileContentLayout(normalizeTileContent({ row: 1, col: 1, kind: "residential", connects: ["N", "S", "E", "W"] }, 3), { blk: 64, seed: 3 });
    for (const it of L.items.filter((x: any) => x.kind === "building")) {
      expect(Math.max(it.door.w, it.door.h), "门跨度").toBe(SCALE.DOOR_WIDTH);
    }
    // 内饰活动区不可达 → validateEntrance 失败。
    expect(validateEntrance({ door: { w: 2, h: 1 }, interior: true, interiorOk: false }).ok).toBe(false);
    expect(validateEntrance({ door: { w: 2, h: 1 }, interior: true, interiorOk: true }).ok).toBe(true);
  });

  it("可见内饰：blacksmith 建筑含炉 + 砧；preset 必备家具全部出现", () => {
    const cell = { row: 1, col: 2, kind: "workshop", connects: ["N", "S"], buildings: [{ id: "bs", type: "blacksmith", sizeClass: "large", interiorVisible: true, interiorPreset: "blacksmith" }] };
    const L = layoutOf(cell);
    const bs = L.items.find((it: any) => it.kind === "building" && it.meta.id === "bs");
    expect(bs).toBeTruthy();
    const furnTiles = new Set((bs as any).furniture.map((f: any) => f.tile));
    expect(furnTiles.has(T.FORGE)).toBe(true);
    expect(furnTiles.has(T.ANVIL)).toBe(true);
    expect(furnTiles.has(T.SHELF)).toBe(true);
  });

  it("placeInterior：必备家具摆下 → ok；过小建筑 → ok=false（触发回退）", () => {
    const big = placeInterior("blacksmith", { x: 0, y: 0, w: 22, h: 18 }, "S", 1);
    expect(big.ok).toBe(true);
    expect(big.placements.length).toBeGreaterThanOrEqual(3);
    const tiny = placeInterior("warehouse", { x: 0, y: 0, w: 4, h: 3 }, "S", 1); // 室内仅 2 格，摆不下 3 货架
    expect(tiny.ok).toBe(false);
  });

  it("摊位不堵主路：任何 stall 格都不落在传送主路带", () => {
    const L = buildGridLayout(RICH, { rich: true, seed: 271828 });
    for (const plan of L.plans) {
      const band = spokeCells(plan.connects, L.blk, 3); // 实刻道路带
      for (const it of (plan.items || []).filter((x: any) => x.kind === "stall")) {
        for (let yy = it.y; yy < it.y + it.h; yy++) for (let xx = it.x; xx < it.x + it.w; xx++) {
          expect(band.has(`${xx},${yy}`), `(${plan.row},${plan.col}) stall@${xx},${yy} 堵路`).toBe(false);
        }
      }
    }
  });

  it("整世界可达 + 不太空：scoreWorldPlayability 每格 pass（入口/互动/传送口可达）", () => {
    const L = buildGridLayout(RICH, { rich: true, seed: 271828 });
    const sc = scoreWorldPlayability(L);
    expect(sc.ok, sc.failing.join("\n")).toBe(true);
    for (const p of sc.perCell) {
      expect(p.reachableInteractionRatio, `(${p.id}) interaction`).toBe(1);
      expect(p.portalConnectivity, `(${p.id}) portal`).toBe(1);
    }
  });

  it("评分硬门：纯空地→EMPTY_GRASS；市集无摊→COMMERCIAL_NO_STALLS；民居无生活物件→RESIDENTIAL_NO_LIFE", () => {
    const grass = Array.from({ length: 64 }, () => new Array(64).fill(T.GRASS));
    const empty = scoreTilePlayability({ subGrid: grass, blk: 64, kind: "market", connects: [], items: [], interactionAnchors: [], counts: {} });
    expect(empty.pass).toBe(false);
    expect(empty.issues).toContain("EMPTY_GRASS");
    expect(empty.issues).toContain("COMMERCIAL_NO_STALLS");
    // 民居：铺满 FLOOR 但无 BED/TABLE。
    const floors = Array.from({ length: 64 }, () => new Array(64).fill(T.FLOOR));
    const noLife = scoreTilePlayability({ subGrid: floors, blk: 64, kind: "residential", connects: [], items: [], interactionAnchors: [], counts: {} });
    expect(noLife.issues).toContain("RESIDENTIAL_NO_LIFE");
  });

  it("回退有界：绝不死循环（fallbacksApplied ≤ 4）", () => {
    for (const cell of RICH.cells) {
      const L = layoutOf(cell);
      expect(L.fallbacksApplied.length).toBeLessThanOrEqual(4);
    }
  });
});
