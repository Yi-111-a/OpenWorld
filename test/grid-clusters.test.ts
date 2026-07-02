import { describe, it, expect } from "vitest";
// 聚落 / 建筑群层（沿道路与水岸铺开，复用比例尺 + 内饰原语）。纯逻辑，无 sharp / 无出图。
import { layClusters } from "../generators/map/src/grid-clusters.mjs";
import { T, SOLID_FURNITURE } from "../generators/map/src/grid-content.mjs";
import { SCALE } from "../generators/map/src/grid-rich.mjs";

const n = 3;
const blk = 64;
const world = n * blk;
const seed = 424242;

function freshGrid(): number[][] {
  return Array.from({ length: world }, () => new Array(world).fill(T.GRASS));
}

// 每 tile 一个 POI，kind 多样，含一个 core（priority 3）。坐标为世界坐标。
const POIS = [
  { id: "poi0", x: 96, y: 96, kind: "market", priority: 3 },        // core, tile (1,1)
  { id: "poi1", x: 30, y: 28, kind: "commercial", priority: 2 },    // tile (0,0)
  { id: "poi2", x: 100, y: 30, kind: "residential", priority: 2 },  // tile (0,1)
  { id: "poi3", x: 160, y: 30, kind: "workshop", priority: 1 },     // tile (0,2)
  { id: "poi4", x: 30, y: 100, kind: "port", priority: 1 },         // tile (1,0)
  { id: "poi5", x: 160, y: 100, kind: "garden", priority: 1 },      // tile (1,2)
  { id: "poi6", x: 30, y: 160, kind: "temple", priority: 1 },       // tile (2,0)
  { id: "poi7", x: 100, y: 160, kind: "village", priority: 1 },     // tile (2,1)
  { id: "poi8", x: 160, y: 160, kind: "palace", priority: 1 },      // tile (2,2)
];

function runEmpty() {
  const grid = freshGrid();
  const out = layClusters(grid, { n, blk, seed, pois: POIS, roadMask: new Set<number>(), blocked: new Set<number>() });
  return { grid, out };
}

describe("grid-clusters：建筑群 / 聚落（沿路与水岸，复用内饰原语）", () => {
  it("(a) layClusters 确定性：同输入 → grid + byTile 逐字节一致", () => {
    const a = runEmpty();
    const b = runEmpty();
    expect(JSON.stringify(a.grid)).toBe(JSON.stringify(b.grid));
    expect(JSON.stringify(a.out.byTile)).toBe(JSON.stringify(b.out.byTile));
    expect(JSON.stringify(a.out.buildings)).toBe(JSON.stringify(b.out.buildings));
  });

  it("(b) 聚落成群：至少一格有 ≥2 座建筑（非孤立散落）", () => {
    const { out } = runEmpty();
    const buildingItemsPerTile = Object.values(out.byTile).map((t: any) =>
      t.items.filter((i: any) => i.kind === "building" || i.kind === "compound").length,
    );
    const clustered = buildingItemsPerTile.filter((c) => c >= 2).length;
    expect(clustered).toBeGreaterThanOrEqual(1);
  });

  it("(c) 每个 building item 落在单一 tile 内（0≤x, x+w≤blk; 0≤y, y+h≤blk）", () => {
    const { out } = runEmpty();
    for (const [k, t] of Object.entries(out.byTile)) {
      for (const it of (t as any).items) {
        expect(it.x, `${k} ${it.kind} x`).toBeGreaterThanOrEqual(0);
        expect(it.y, `${k} ${it.kind} y`).toBeGreaterThanOrEqual(0);
        expect(it.x + it.w, `${k} ${it.kind} x+w`).toBeLessThanOrEqual(blk);
        expect(it.y + it.h, `${k} ${it.kind} y+h`).toBeLessThanOrEqual(blk);
      }
    }
  });

  it("(d) 任何 building / stall 格都不落在 roadMask 或 blocked", () => {
    const grid = freshGrid();
    const roadMask = new Set<number>();
    const blocked = new Set<number>();
    // 每 tile 横向中路带（半宽 3）。
    for (let r = 0; r < n; r++) {
      const cy = r * blk + (blk >> 1);
      for (let x = 0; x < world; x++) for (let dy = -3; dy <= 3; dy++) roadMask.add((cy + dy) * world + x);
    }
    // tile(1,0) 一块水域阻挡。
    for (let y = 70; y < 100; y++) for (let x = 5; x < 30; x++) blocked.add(y * world + x);

    const out = layClusters(grid, { n, blk, seed, pois: POIS, roadMask, blocked });
    let inRoad = 0;
    let inBlocked = 0;
    for (const [k, t] of Object.entries(out.byTile)) {
      const [tr, tc] = k.split(",").map(Number);
      const ox = tc * blk, oy = tr * blk;
      for (const it of (t as any).items) {
        if (!(it.kind === "building" || it.kind === "stall" || it.kind === "compound")) continue;
        for (let yy = 0; yy < it.h; yy++) for (let xx = 0; xx < it.w; xx++) {
          const wx = ox + it.x + xx, wy = oy + it.y + yy;
          const idx = wy * world + wx;
          if (roadMask.has(idx)) inRoad++;
          if (blocked.has(idx)) inBlocked++;
        }
      }
    }
    expect(inRoad).toBe(0);
    expect(inBlocked).toBe(0);
  });

  it("(e) 至少一个商业聚落有 ≥1 个 STALL", () => {
    const { out } = runEmpty();
    let commercialWithStall = false;
    for (const poi of POIS) {
      if (poi.kind !== "commercial" && poi.kind !== "market") continue;
      const tr = Math.floor(poi.y / blk), tc = Math.floor(poi.x / blk);
      const t = (out.byTile as any)[`${tr},${tc}`];
      if (t && t.items.some((i: any) => i.kind === "stall")) commercialWithStall = true;
    }
    expect(commercialWithStall).toBe(true);
    // 全图至少存在一处 STALL（市集/商业聚落正面摊位）。
    const anyStall = Object.values(out.byTile).some((t: any) => t.items.some((i: any) => i.kind === "stall"));
    expect(anyStall).toBe(true);
  });

  it("(f) 内饰复用 grid-rich：建成建筑内部有 SOLID_FURNITURE 家具，且门跨度 === SCALE.DOOR_WIDTH", () => {
    const { grid, out } = runEmpty();
    let interiorBuildings = 0;
    for (const [k, t] of Object.entries(out.byTile)) {
      const [tr, tc] = k.split(",").map(Number);
      const ox = tc * blk, oy = tr * blk;
      for (const it of (t as any).items) {
        if (it.kind !== "building" || !it.door) continue;
        // 门跨度 = DOOR_WIDTH（2 宽门洞）。
        const span = Math.max(it.door.w, it.door.h);
        // 内部（不含墙环）SOLID_FURNITURE 家具数。
        let furn = 0;
        for (let yy = 1; yy < it.h - 1; yy++) for (let xx = 1; xx < it.w - 1; xx++) {
          const wx = ox + it.x + xx, wy = oy + it.y + yy;
          if (SOLID_FURNITURE.has(grid[wy][wx])) furn++;
        }
        if (furn > 0) {
          interiorBuildings++;
          expect(span, `${k} door span`).toBe(SCALE.DOOR_WIDTH);
        }
      }
    }
    // 至少一座建筑确实摆了内饰家具（证明复用 placeInterior，不是空盒子）。
    expect(interiorBuildings).toBeGreaterThanOrEqual(1);
  });

  it("byTile 中 building item 的世界坐标与 buildings 列表一致（坐标契约自洽）", () => {
    const { out } = runEmpty();
    const fromItems = new Set<string>();
    for (const [k, t] of Object.entries(out.byTile)) {
      const [tr, tc] = k.split(",").map(Number);
      const ox = tc * blk, oy = tr * blk;
      for (const it of (t as any).items) {
        if (it.kind !== "building") continue;
        fromItems.add(`${ox + it.x},${oy + it.y},${it.w},${it.h}`);
      }
    }
    let matched = 0;
    for (const b of out.buildings) {
      if (fromItems.has(`${b.x},${b.y},${b.w},${b.h}`)) matched++;
    }
    // buildings 含 building + compound；至少所有 building item 都在列表里。
    expect(matched).toBe(fromItems.size);
    expect(fromItems.size).toBeGreaterThanOrEqual(1);
  });
});

describe("grid-clusters：大宅模式（贾府院落）", () => {
  const MPOIS = [
    { id: "m0", x: 96, y: 96, kind: "palace", priority: 3 },       // core → super 大院
    { id: "m1", x: 100, y: 30, kind: "residential", priority: 2 },// big 大院
    { id: "m2", x: 160, y: 160, kind: "temple", priority: 1 },    // mid 院
  ];
  const runMansion = () => {
    const grid = freshGrid();
    const out = layClusters(grid, { n, blk, seed, pois: MPOIS, roadMask: new Set<number>(), blocked: new Set<number>(), mansion: true });
    return { grid, out };
  };

  it("mansion：每院落地为大院落（compound，尺寸远超单栋小屋）+ 含外墙天井内饰", () => {
    const { grid, out } = runMansion();
    const compounds = Object.values(out.byTile).flatMap((t: any) => t.items).filter((it: any) => it.kind === "compound");
    expect(compounds.length).toBeGreaterThanOrEqual(2);
    // 至少一座超大院（core，w 或 h ≥ 30），远大于旧的 ~9×8 单栋。
    expect(compounds.some((c: any) => Math.max(c.w, c.h) >= 30)).toBe(true);
    // 每个院落都 ≥ 18（大院，非小屋）。
    expect(compounds.every((c: any) => Math.max(c.w, c.h) >= 18)).toBe(true);
    // 院落含外墙(WALL) + 室内地板(FLOOR) + 家具(SOLID_FURNITURE) → 切顶内饰成立。
    let wall = 0, floor = 0, furn = 0;
    for (let y = 0; y < world; y++) for (let x = 0; x < world; x++) {
      const v = grid[y][x];
      if (v === T.WALL) wall++; else if (v === T.FLOOR) floor++; else if (SOLID_FURNITURE.has(v)) furn++;
    }
    expect(wall).toBeGreaterThan(0); expect(floor).toBeGreaterThan(0); expect(furn).toBeGreaterThan(0);
    // 门跨度 = DOOR_WIDTH。
    expect(compounds.every((c: any) => c.door && c.door.w === SCALE.DOOR_WIDTH)).toBe(true);
  });

  it("mansion：单院 bbox 不跨 tile；确定性逐字节一致", () => {
    const { out } = runMansion();
    for (const [, t] of Object.entries(out.byTile)) {
      for (const it of (t as any).items) {
        expect(it.x).toBeGreaterThanOrEqual(0); expect(it.y).toBeGreaterThanOrEqual(0);
        expect(it.x + it.w).toBeLessThanOrEqual(blk); expect(it.y + it.h).toBeLessThanOrEqual(blk);
      }
    }
    const a = runMansion(), b = runMansion();
    expect(JSON.stringify(a.grid)).toBe(JSON.stringify(b.grid));
  });
});
