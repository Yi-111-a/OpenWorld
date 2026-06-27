import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildQuadMapDesign,
  defaultQuadDesign,
  generateQuadAssets,
} from "../generators/map/src/quad-world-runner.mjs";
import { isMapGraphConnected } from "../orchestrator/src/multi-map-designer.mjs";
import { largestWalkableComponent } from "../generators/map/src/compose-worlds.mjs";

// WX-MAP-REQ-008 / WX-MAP-TEST-008 — 无缝 2×2 大世界确定性拼装：拓扑 / 连通 / 字节一致。

describe("buildQuadMapDesign：拓扑 + 邻接对位 + 连通", () => {
  const design = buildQuadMapDesign(defaultQuadDesign());

  it("产出 4 张地图", () => {
    expect(design.maps).toHaveLength(4);
    expect(design.maps.map((m: { id: string }) => m.id).sort()).toEqual([
      "q_0_0",
      "q_0_1",
      "q_1_0",
      "q_1_1",
    ]);
  });

  it("mapGraph 含 8 条有向边（4 无向邻接），east↔west / south↔north 对位正确", () => {
    expect(design.mapGraph).toHaveLength(8);
    const set = new Set(
      design.mapGraph.map(
        (e: { fromMapId: string; toMapId: string; fromSide: string; toSide: string }) =>
          `${e.fromMapId}:${e.fromSide}->${e.toMapId}:${e.toSide}`,
      ),
    );
    const expected = [
      "q_0_0:east->q_0_1:west",
      "q_0_1:west->q_0_0:east",
      "q_1_0:east->q_1_1:west",
      "q_1_1:west->q_1_0:east",
      "q_0_0:south->q_1_0:north",
      "q_1_0:north->q_0_0:south",
      "q_0_1:south->q_1_1:north",
      "q_1_1:north->q_0_1:south",
    ];
    for (const e of expected) expect(set.has(e), `缺边 ${e}`).toBe(true);
  });

  it("4 图从任一图出发全连通", () => {
    const ids = design.maps.map((m: { id: string }) => m.id);
    for (const start of ids) {
      expect(isMapGraphConnected(ids, design.mapGraph, start), `从 ${start} 不连通`).toBe(true);
    }
  });
});

describe("generateQuadAssets：bundle 齐备 + 接缝主路连通 + 字节一致", () => {
  let baseA: string;
  let baseB: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let resultA: any;
  const quad = defaultQuadDesign();

  beforeAll(async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "wx-quad-"));
    baseA = path.join(root, "runA");
    baseB = path.join(root, "runB");
    resultA = await generateQuadAssets(quad, baseA);
    await generateQuadAssets(defaultQuadDesign(), baseB);
  });
  afterAll(() => {
    try {
      fs.rmSync(path.dirname(baseA), { recursive: true, force: true });
    } catch {
      /* best-effort */
    }
  });

  it("四块各有 tmj+background+walkable 三件套", () => {
    expect(resultA.maps).toHaveLength(4);
    for (const m of resultA.maps) {
      const dir = path.join(baseA, "map", m.id);
      for (const f of ["06-final.tmj", "06-background.png", "05-walkable-grid.json"]) {
        expect(fs.existsSync(path.join(dir, f)), `${m.id}/${f}`).toBe(true);
      }
    }
  });

  it("每块全部 portal 落点格在该块同一最大连通可走块内（接缝主路连通、落点在路上）", () => {
    const portalsByMap = new Map<string, Array<{ x: number; y: number }>>();
    for (const e of resultA.mapGraph) {
      if (e.fromPortal) {
        if (!portalsByMap.has(e.fromMapId)) portalsByMap.set(e.fromMapId, []);
        portalsByMap.get(e.fromMapId)!.push(e.fromPortal);
      }
    }
    expect(portalsByMap.size).toBe(4);
    for (const m of resultA.maps) {
      const wg = JSON.parse(
        fs.readFileSync(path.join(baseA, "map", m.id, "05-walkable-grid.json"), "utf-8"),
      );
      const comp = largestWalkableComponent(wg.grid, wg.gridWidth, wg.gridHeight);
      const portals = portalsByMap.get(m.id) || [];
      expect(portals.length, `${m.id} 应有 2 个接缝 portal`).toBe(2);
      for (const p of portals) {
        const gx = Math.floor(p.x / wg.tileSize);
        const gy = Math.floor(p.y / wg.tileSize);
        expect(comp.has(`${gx},${gy}`), `${m.id} portal (${gx},${gy}) 应在最大连通块内`).toBe(true);
      }
    }
  });

  it("同一 quad 设计两次生成：tmj / walkable / 背景 PNG 逐字节一致", () => {
    for (const m of resultA.maps) {
      for (const f of ["06-final.tmj", "05-walkable-grid.json", "06-background.png"]) {
        const a = fs.readFileSync(path.join(baseA, "map", m.id, f));
        const b = fs.readFileSync(path.join(baseB, "map", m.id, f));
        expect(Buffer.compare(a, b), `${m.id}/${f} 字节一致`).toBe(0);
      }
    }
  });
});
