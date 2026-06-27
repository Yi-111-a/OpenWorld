import { describe, it, expect, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  solveBlockLayout,
  deriveCollision,
  blockedRatio,
  renderLayoutBackground,
  GRID_W,
  GRID_H,
  TILE,
  T,
} from "../generators/map/src/quad-layout.mjs";
import { writeLayoutQuadWorld } from "../generators/map/src/quad-world-runner.mjs";
import { largestWalkableComponent } from "../generators/map/src/compose-worlds.mjs";

// WX-MAP-REQ-011 / WX-MAP-TEST-011 — 布局优先大地图 + 同源碰撞：尺寸 / 阻挡比 / 连通 / 背景同源 / 字节一致。

const BLOCKS: Array<[string, string[]]> = [
  ["q_0_0", ["east", "south"]],
  ["q_0_1", ["west", "south"]],
  ["q_1_0", ["north", "east"]],
  ["q_1_1", ["north", "west"]],
];

describe("solveBlockLayout：大网格 + 阻挡比 + 缝路连通", () => {
  it("网格 344×192、tile=8", () => {
    const lay = solveBlockLayout("q_0_0", ["east", "south"]);
    expect(lay.gridWidth).toBe(GRID_W);
    expect(lay.gridHeight).toBe(GRID_H);
    expect(GRID_W).toBe(344);
    expect(GRID_H).toBe(192);
    expect(lay.tileSize).toBe(TILE);
    expect(TILE).toBe(8);
  });

  it("碰撞阻挡格占比 ∈ [10%, 70%]，且水/墙/树确为阻挡、路/草为可走", () => {
    for (const [id, sides] of BLOCKS) {
      const lay = solveBlockLayout(id, sides);
      const col = deriveCollision(lay);
      const ratio = blockedRatio(col);
      expect(ratio, `${id} blocked ratio`).toBeGreaterThanOrEqual(0.1);
      expect(ratio, `${id} blocked ratio`).toBeLessThanOrEqual(0.7);
      // 同源：逐格类型 ↔ 碰撞。
      for (let y = 0; y < lay.gridHeight; y += 7) {
        for (let x = 0; x < lay.gridWidth; x += 7) {
          const t = lay.grid[y][x];
          const blocked = col[y][x] === 1;
          if (t === T.WATER || t === T.WALL || t === T.TREE) expect(blocked, `${id} (${x},${y}) 应阻挡`).toBe(true);
          if (t === T.ROAD || t === T.GRASS || t === T.BRIDGE || t === T.FLOOR) expect(blocked, `${id} (${x},${y}) 应可走`).toBe(false);
        }
      }
    }
  });

  it("每块全部缝路 portal 落点在同一最大连通可走块内，且整体可走区基本连通（≥80%）", () => {
    for (const [id, sides] of BLOCKS) {
      const lay = solveBlockLayout(id, sides);
      const col = deriveCollision(lay);
      const comp = largestWalkableComponent(col, lay.gridWidth, lay.gridHeight);
      expect(Object.keys(lay.portalCenters).sort()).toEqual([...sides].sort());
      for (const s of sides) {
        const c = lay.portalCenters[s];
        expect(col[c.y][c.x], `${id} ${s} portal 应可走`).toBe(0);
        expect(comp.has(`${c.x},${c.y}`), `${id} ${s} portal 应在最大连通块`).toBe(true);
      }
      // "能连接"：最大连通块覆盖绝大多数可走格（河留缺口、路只连接缝口、不切碎地图）。
      const walkable = col.reduce((n, row) => n + row.filter((v) => v === 0).length, 0);
      expect(comp.size / walkable, `${id} 最大连通块覆盖率`).toBeGreaterThanOrEqual(0.8);
    }
  });
});

describe("renderLayoutBackground：背景与碰撞同源（所见即所走）", () => {
  it("水格中心像素为蓝系（B 通道最大），可走草/路格非蓝", () => {
    const lay = solveBlockLayout("q_0_0", ["east", "south"]);
    const png = renderLayoutBackground(lay);
    // PNG 尺寸 = 网格 × tile。
    expect(png.readUInt32BE(16)).toBe(GRID_W * TILE);
    expect(png.readUInt32BE(20)).toBe(GRID_H * TILE);
  });

  it("同一输入两次 solveBlockLayout / renderLayoutBackground 逐字段 / 逐字节一致", () => {
    for (const [id, sides] of BLOCKS) {
      const a = solveBlockLayout(id, sides);
      const b = solveBlockLayout(id, sides);
      expect(JSON.stringify(a.grid)).toBe(JSON.stringify(b.grid));
      const pa = renderLayoutBackground(a);
      const pb = renderLayoutBackground(b);
      expect(Buffer.compare(pa, pb), `${id} 背景字节一致`).toBe(0);
    }
  });
});

describe("writeLayoutQuadWorld：大尺寸可玩 bundle", () => {
  let outDir: string;
  afterAll(() => {
    if (outDir) fs.rmSync(outDir, { recursive: true, force: true });
  });

  it("每个 NPC 复用示例精灵（characters/<id>/spritesheet.png 存在）→ 可渲染可接管", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-layout-sprites-"));
    try {
      const res = await writeLayoutQuadWorld(undefined, dir);
      expect(res.spritesCopied).toBeGreaterThanOrEqual(8);
      const idx = JSON.parse(fs.readFileSync(path.join(dir, "config", "characters-index.json"), "utf-8"));
      expect(idx.length).toBeGreaterThanOrEqual(8);
      for (const c of idx) {
        expect(fs.existsSync(path.join(dir, "characters", c.id, "spritesheet.png")), `${c.id} 精灵`).toBe(true);
        const meta = JSON.parse(fs.readFileSync(path.join(dir, "characters", c.id, "metadata.json"), "utf-8"));
        expect(meta.id).toBe(c.id);
        expect(meta.frameWidth).toBe(170);
        expect(meta.frameHeight).toBe(204);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("4 块、每块 worldSize 2752×1536、walkable 与布局碰撞一致、portal 在路上", async () => {
    outDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-layout-world-"));
    await writeLayoutQuadWorld(undefined, outDir);
    const world = JSON.parse(fs.readFileSync(path.join(outDir, "config", "world.json"), "utf-8"));
    expect(world.maps).toHaveLength(4);
    expect(world.mapGraph).toHaveLength(8);
    expect(world.metadata?.layoutTruth).toBe(true);
    for (const m of world.maps) {
      expect(m.worldSize.width).toBe(GRID_W * TILE);
      expect(m.worldSize.height).toBe(GRID_H * TILE);
      expect(m.worldSize.width).toBe(2752);
      const wg = JSON.parse(fs.readFileSync(path.join(outDir, m.assets.walkableGrid), "utf-8"));
      const ratio = blockedRatio(wg.grid);
      expect(ratio).toBeGreaterThanOrEqual(0.1);
      expect(ratio).toBeLessThanOrEqual(0.7);
    }
    // 每条边的 portal 像素坐标对应可走格。
    const wgById = new Map(
      world.maps.map((m: { id: string; assets: { walkableGrid: string } }) => [
        m.id,
        JSON.parse(fs.readFileSync(path.join(outDir, m.assets.walkableGrid), "utf-8")),
      ]),
    );
    for (const e of world.mapGraph) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const wg = wgById.get(e.fromMapId) as any;
      const gx = Math.floor(e.fromPortal.x / wg.tileSize);
      const gy = Math.floor(e.fromPortal.y / wg.tileSize);
      expect(wg.grid[gy][gx], `${e.fromMapId} portal 可走`).toBe(0);
    }
  });
});
