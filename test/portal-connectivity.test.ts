import { describe, it, expect, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  portalOnSide,
  largestWalkableComponent,
  composeWorlds,
} from "../generators/map/src/compose-worlds.mjs";

// WX-MAP-REQ-007 / WX-MAP-TEST-007 —— 穿行落点：传送口必须在路上、与路网连通、确定性、贴近所选边。
// 修复前：portalOnSide 沿边扫描首个可走格 → 可能落到孤立可走块（角色凭空出现、不连通）。
// 修复后：优先取该图真实路网节点（mainAreaPoints，互相连通）里离指定边最近者；无路网点时兜底落最大连通块。

const TILE = 16;

function ringGrid(gw: number, gh: number): number[][] {
  // 外环为墙(1)，内部可走(0)。
  const g: number[][] = [];
  for (let y = 0; y < gh; y++) {
    const row: number[] = [];
    for (let x = 0; x < gw; x++) {
      row.push(x === 0 || y === 0 || x === gw - 1 || y === gh - 1 ? 1 : 0);
    }
    g.push(row);
  }
  return g;
}

describe("portalOnSide：优先落在路网节点上、离边最近、确定性", () => {
  const gw = 10;
  const gh = 8;
  const grid = ringGrid(gw, gh);
  // 路网点（像素中心，本就互相连通）。
  const pts = [
    { id: "left", x: 2 * TILE + 8, y: 3 * TILE + 8 }, // 近西边
    { id: "right", x: 8 * TILE + 8, y: 4 * TILE + 8 }, // 近东边
    { id: "top", x: 5 * TILE + 8, y: 1 * TILE + 8 }, // 近北边
    { id: "bottom", x: 5 * TILE + 8, y: 6 * TILE + 8 }, // 近南边
  ];

  it("四个方向各取到离该边最近的路网点", () => {
    expect(portalOnSide(grid, gw, gh, TILE, "east", pts)).toEqual({ x: pts[1].x, y: pts[1].y });
    expect(portalOnSide(grid, gw, gh, TILE, "west", pts)).toEqual({ x: pts[0].x, y: pts[0].y });
    expect(portalOnSide(grid, gw, gh, TILE, "north", pts)).toEqual({ x: pts[2].x, y: pts[2].y });
    expect(portalOnSide(grid, gw, gh, TILE, "south", pts)).toEqual({ x: pts[3].x, y: pts[3].y });
  });

  it("返回点一定属于给定路网点集合（即落在路上、与路网连通）", () => {
    for (const side of ["north", "south", "east", "west"] as const) {
      const p = portalOnSide(grid, gw, gh, TILE, side, pts);
      expect(pts.some((q) => q.x === p.x && q.y === p.y), `${side} 落点应是某个路网节点`).toBe(true);
    }
  });

  it("同输入两次结果逐字段一致（确定性）", () => {
    expect(portalOnSide(grid, gw, gh, TILE, "east", pts)).toEqual(
      portalOnSide(grid, gw, gh, TILE, "east", pts),
    );
  });
});

describe("portalOnSide 兜底：无路网点 → 落最大连通可走块（不落孤立块）", () => {
  const gw = 10;
  const gh = 8;
  // 在 x=6 整列内部设墙，把内部劈成左块(x1..5)与右孤立块(x7..8)；左块更大。
  const grid = ringGrid(gw, gh);
  for (let y = 1; y < gh - 1; y++) grid[y][6] = 1;

  it("最大连通块识别正确（左块格数 > 右块）", () => {
    const comp = largestWalkableComponent(grid, gw, gh);
    // 左块 x∈[1,5], y∈[1,6] = 5*6 = 30 格。
    expect(comp.size).toBe(30);
    expect(comp.has("5,4")).toBe(true); // 左块
    expect(comp.has("8,4")).toBe(false); // 右孤立块不属于最大块
  });

  it("east 兜底落点取自最大块（x<右孤立块），且确定性", () => {
    const p1 = portalOnSide(grid, gw, gh, TILE, "east", []);
    const p2 = portalOnSide(grid, gw, gh, TILE, "east", undefined as unknown as []);
    expect(p1).toEqual(p2); // 确定性
    // 最大块中离东边最近者为 x=5（孤立块 x=7/8 被排除）。
    expect(p1.x).toBe(5 * TILE + 8);
    expect(p1.x).toBeLessThan(7 * TILE); // 绝不落到右孤立块
  });
});

describe("composeWorlds：复用真实示例世界，传送口落在各图 mainAreaPoints 上、确定性", () => {
  const ROOT = path.resolve(__dirname, "..");
  const A = path.join(ROOT, "library/worlds/world_2026-04-19T08-31-24");
  const B = path.join(ROOT, "library/worlds/world_2026-04-19T17-12-41");
  const haveWorlds = fs.existsSync(A) && fs.existsSync(B);
  const tmpDirs: string[] = [];

  afterAll(() => {
    for (const d of tmpDirs) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {
        // best-effort
      }
    }
  });

  function compose(): { outDir: string; graph: { fromMapId: string; toMapId: string; fromPortal?: { x: number; y: number }; toPortal?: { x: number; y: number } }[]; pointsById: Map<string, { x: number; y: number }[]> } {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-compose-"));
    tmpDirs.push(outDir);
    composeWorlds(
      [
        { srcDir: A, mapId: "bianjing", name: "汴京", side: "east" },
        { srcDir: B, mapId: "hamlet", name: "Hamlet", side: "west" },
      ],
      [{ from: "bianjing", to: "hamlet", fromSide: "east", toSide: "west", name: "→村", backName: "→京" }],
      outDir,
    );
    const world = JSON.parse(fs.readFileSync(path.join(outDir, "config", "world.json"), "utf-8"));
    const pointsById = new Map<string, { x: number; y: number }[]>();
    for (const m of world.maps) pointsById.set(m.id, (m.mainAreaPoints || []).map((p: { x: number; y: number }) => ({ x: p.x, y: p.y })));
    return { outDir, graph: world.mapGraph, pointsById };
  }

  it.runIf(haveWorlds)("每条边的 fromPortal/toPortal 都精确等于对应图的某个 mainAreaPoint", () => {
    const { graph, pointsById } = compose();
    expect(graph.length).toBe(2); // 双向
    for (const e of graph) {
      const fromPts = pointsById.get(e.fromMapId)!;
      const toPts = pointsById.get(e.toMapId)!;
      expect(fromPts.some((p) => p.x === e.fromPortal!.x && p.y === e.fromPortal!.y), `${e.fromMapId} fromPortal 在路网上`).toBe(true);
      expect(toPts.some((p) => p.x === e.toPortal!.x && p.y === e.toPortal!.y), `${e.toMapId} toPortal 在路网上`).toBe(true);
    }
  });

  it.runIf(haveWorlds)("east 门取 bianjing 最大 x 的路网点；west 门取 hamlet 最小 x 的路网点（贴近所选边）", () => {
    const { graph, pointsById } = compose();
    const edge = graph.find((e) => e.fromMapId === "bianjing" && e.toMapId === "hamlet")!;
    const bjPts = pointsById.get("bianjing")!;
    const hmPts = pointsById.get("hamlet")!;
    const maxX = Math.max(...bjPts.map((p) => p.x));
    const minX = Math.min(...hmPts.map((p) => p.x));
    expect(edge.fromPortal!.x).toBe(maxX); // east → 路网中最靠东者
    expect(edge.toPortal!.x).toBe(minX); // west → 路网中最靠西者
  });

  it.runIf(haveWorlds)("同输入两次 compose 的 portal 坐标完全一致（确定性）", () => {
    const a = compose();
    const b = compose();
    const key = (g: typeof a.graph) => g.map((e) => `${e.fromMapId}->${e.toMapId}:${e.fromPortal!.x},${e.fromPortal!.y}|${e.toPortal!.x},${e.toPortal!.y}`).join(";");
    expect(key(a.graph)).toBe(key(b.graph));
  });
});
