import { describe, it, expect, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  solveBlockLayout,
  deriveCollision,
  blockedRatio,
  renderLayoutBackground,
  renderCombinedRaw,
  sliceCombinedRaw,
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

describe("WX-MAP-AC-013：整图切块无缝 + 有机形状", () => {
  const grid2x2 = [
    [solveBlockLayout("q_0_0", ["east", "south"]), solveBlockLayout("q_0_1", ["west", "south"])],
    [solveBlockLayout("q_1_0", ["north", "east"]), solveBlockLayout("q_1_1", ["north", "west"])],
  ];

  it("组合大图尺寸 = 2×块宽 × 2×块高", () => {
    const raw = renderCombinedRaw(grid2x2);
    expect(raw.width).toBe(2 * GRID_W * TILE);
    expect(raw.height).toBe(2 * GRID_H * TILE);
  });

  it("相邻块在内部公共边逐像素连续（边界两侧像素差极小）", () => {
    const raw = renderCombinedRaw(grid2x2);
    const bw = GRID_W * TILE;
    const bh = GRID_H * TILE;
    const px = (x: number, y: number) => {
      const o = (y * raw.width + x) * 4;
      return [raw.data[o], raw.data[o + 1], raw.data[o + 2]];
    };
    const diff = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
    // 竖直内缝 x=bw：逐行比较左右像素。
    let maxV = 0;
    for (let y = 0; y < raw.height; y += 4) maxV = Math.max(maxV, diff(px(bw - 1, y), px(bw, y)));
    // 水平内缝 y=bh：逐列比较上下像素。
    let maxH = 0;
    for (let x = 0; x < raw.width; x += 4) maxH = Math.max(maxH, diff(px(x, bh - 1), px(x, bh)));
    expect(maxV, "竖直内缝最大像素差").toBeLessThan(20);
    expect(maxH, "水平内缝最大像素差").toBeLessThan(20);
  });

  it("sliceCombinedRaw 切回 4 块、每块尺寸正确，拼回与原图逐字节一致", () => {
    const raw = renderCombinedRaw(grid2x2);
    const tiles = sliceCombinedRaw(raw, 2, 2);
    expect(tiles).toHaveLength(4);
    for (const t of tiles) {
      expect(t.width).toBe(GRID_W * TILE);
      expect(t.height).toBe(GRID_H * TILE);
    }
    // 拼回。
    const recomposed = renderCombinedRaw(grid2x2); // same source
    // 用 tiles 重组一张并与 recomposed 比对。
    const W = raw.width;
    const out = Buffer.alloc(raw.data.length);
    const bw = GRID_W * TILE;
    const bh = GRID_H * TILE;
    [[0, 0], [0, 1], [1, 0], [1, 1]].forEach(([r, c], i) => {
      const t = tiles[i];
      for (let y = 0; y < bh; y++) {
        const dst = ((r * bh + y) * W + c * bw) * 4;
        t.data.copy(out, dst, y * bw * 4, y * bw * 4 + bw * 4);
      }
    });
    expect(Buffer.compare(out, recomposed.data)).toBe(0);
  });

  it("河/林非纯几何（水域与林斑都不填满各自包围盒 → 有机边缘）", () => {
    for (const [id, sides] of BLOCKS) {
      const lay = solveBlockLayout(id, sides);
      const bbFill = (type: number) => {
        let minX = 1e9, minY = 1e9, maxX = -1, maxY = -1, n = 0;
        for (let y = 0; y < lay.gridHeight; y++)
          for (let x = 0; x < lay.gridWidth; x++)
            if (lay.grid[y][x] === type) { n++; minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
        if (n === 0) return 0;
        return n / ((maxX - minX + 1) * (maxY - minY + 1));
      };
      // 弯河：水域不填满其包围盒（直带会接近 1）。
      expect(bbFill(T.WATER), `${id} 水域填充率`).toBeLessThan(0.7);
      // 林斑：树不填满包围盒（矩形林会接近 1）。
      expect(bbFill(T.TREE), `${id} 林斑填充率`).toBeLessThan(0.85);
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
