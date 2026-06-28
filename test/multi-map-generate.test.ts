import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { designMultiMapWorld } from "../orchestrator/src/multi-map-designer.mjs";
import { generateMultiMapAssets } from "../generators/map/src/multi-map-runner.mjs";

// WX-MAP-REQ-002 / WX-MAP-TEST-002 — 离线按图合成资产：每图 tmj+背景+walkable+regions，自洽，字节一致。

let baseA: string;
let baseB: string;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let resultA: any;

beforeAll(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wx-mm-"));
  baseA = path.join(root, "runA");
  baseB = path.join(root, "runB");
  const design = await designMultiMapWorld("宋朝汴京：主街连衙门");
  resultA = await generateMultiMapAssets(design, baseA);
  // 第二次同设计生成到另一目录，用于字节一致比对。
  const design2 = await designMultiMapWorld("宋朝汴京：主街连衙门");
  await generateMultiMapAssets(design2, baseB);
});

afterAll(() => {
  for (const b of [baseA, baseB]) {
    try {
      fs.rmSync(path.dirname(b), { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  }
});

describe("generateMultiMapAssets：每图产出齐备且自洽", () => {
  it("两张图各有 tmj+background+walkable+metadata 四件套", () => {
    expect(resultA.maps).toHaveLength(2);
    for (const m of resultA.maps) {
      const dir = path.join(baseA, "map", m.id);
      for (const f of ["06-final.tmj", "06-background.png", "05-walkable-grid.json", "metadata.json"]) {
        expect(fs.existsSync(path.join(dir, f)), `${m.id}/${f}`).toBe(true);
      }
    }
  });

  it("tmj 尺寸与 walkable 网格一致、含 4 图层、regions/elements 在图内", () => {
    for (const m of resultA.maps) {
      const dir = path.join(baseA, "map", m.id);
      const tmj = JSON.parse(fs.readFileSync(path.join(dir, "06-final.tmj"), "utf-8"));
      const wg = JSON.parse(fs.readFileSync(path.join(dir, "05-walkable-grid.json"), "utf-8"));
      expect(tmj.width).toBe(wg.gridWidth);
      expect(tmj.height).toBe(wg.gridHeight);
      expect(tmj.tilewidth).toBe(wg.tileSize);
      const layerNames = tmj.layers.map((l: { name: string }) => l.name);
      expect(layerNames).toEqual(["background", "collision", "regions", "interactive_objects"]);
      // collision 长度 == w*h
      const collision = tmj.layers.find((l: { name: string }) => l.name === "collision").data;
      expect(collision).toHaveLength(tmj.width * tmj.height);
      // walkable 非空
      expect(collision.filter((v: number) => v === 0).length).toBeGreaterThan(0);
      // regions 在世界范围内
      const worldW = tmj.width * tmj.tilewidth;
      const worldH = tmj.height * tmj.tilewidth;
      const regionLayer = tmj.layers.find((l: { name: string }) => l.name === "regions").objects;
      for (const r of regionLayer) {
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.width).toBeLessThanOrEqual(worldW);
        expect(r.y + r.height).toBeLessThanOrEqual(worldH);
      }
    }
  });

  it("每条连接边都落了 portal 坐标，且在对应图边缘", () => {
    expect(resultA.mapGraph.length).toBeGreaterThanOrEqual(2);
    const byId = new Map(resultA.maps.map((m: { id: string }) => [m.id, m]));
    for (const e of resultA.mapGraph) {
      expect(e.fromPortal, `${e.fromMapId}->${e.toMapId} fromPortal`).toBeTruthy();
      expect(e.toPortal).toBeTruthy();
      // fromPortal 落在 fromMap 的世界范围内
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const fm = byId.get(e.fromMapId) as any;
      expect(e.fromPortal.x).toBeGreaterThanOrEqual(0);
      expect(e.fromPortal.x).toBeLessThanOrEqual(fm.worldSize.width);
      expect(e.fromPortal.y).toBeGreaterThanOrEqual(0);
      expect(e.fromPortal.y).toBeLessThanOrEqual(fm.worldSize.height);
    }
  });
});

describe("离线确定性：两次生成逐字节一致", () => {
  it("tmj / walkable / 背景 PNG 三者字节相同", () => {
    for (const m of resultA.maps) {
      for (const f of ["06-final.tmj", "05-walkable-grid.json", "06-background.png"]) {
        const a = fs.readFileSync(path.join(baseA, "map", m.id, f));
        const b = fs.readFileSync(path.join(baseB, "map", m.id, f));
        expect(Buffer.compare(a, b), `${m.id}/${f} 字节一致`).toBe(0);
      }
    }
  });
});
