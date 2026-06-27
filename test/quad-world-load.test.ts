import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeQuadWorld, defaultQuadDesign } from "../generators/map/src/quad-world-runner.mjs";

// WX-MAP-REQ-010 / WX-MAP-TEST-010 — 2×2 bundle 作为多图世界可被既有加载器消费：4 图 + 角色按 mapId 归属 + vendors。

describe("writeQuadWorld：产出合法多图世界 bundle", () => {
  let outDir: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let world: any;

  beforeAll(async () => {
    outDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-quad-world-"));
    await writeQuadWorld(defaultQuadDesign(), outDir);
    world = JSON.parse(fs.readFileSync(path.join(outDir, "config", "world.json"), "utf-8"));
  });
  afterAll(() => {
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it("world.json：maps.length===4、mapGraph.length===8、metadata.multiMap", () => {
    expect(Array.isArray(world.maps)).toBe(true);
    expect(world.maps).toHaveLength(4);
    expect(world.mapGraph).toHaveLength(8);
    expect(world.metadata?.multiMap).toBe(true);
  });

  it("每张 map 自带 locations / mainAreaPoints / worldSize / 资产路径", () => {
    for (const m of world.maps) {
      expect(Array.isArray(m.locations)).toBe(true);
      expect(m.locations.length).toBeGreaterThan(0);
      expect(Array.isArray(m.mainAreaPoints)).toBe(true);
      expect(m.worldSize?.width).toBeGreaterThan(0);
      expect(m.assets?.tmj).toContain(`map/${m.id}/`);
      expect(m.assets?.background).toContain(`map/${m.id}/`);
      expect(m.assets?.walkableGrid).toContain(`map/${m.id}/`);
      // 资产文件真实存在。
      for (const rel of [m.assets.tmj, m.assets.background, m.assets.walkableGrid]) {
        expect(fs.existsSync(path.join(outDir, rel)), rel).toBe(true);
      }
    }
  });

  it("每个角色档案带合法 mapId（∈ 四块）且落到该块", () => {
    const ids = new Set(["q_0_0", "q_0_1", "q_1_0", "q_1_1"]);
    const charDir = path.join(outDir, "config", "characters");
    const files = fs.readdirSync(charDir).filter((f) => f.endsWith(".json") && f !== "characters-index.json");
    expect(files.length).toBeGreaterThanOrEqual(8); // 4 块 × 2 NPC
    const seenMaps = new Set<string>();
    for (const f of files) {
      const prof = JSON.parse(fs.readFileSync(path.join(charDir, f), "utf-8"));
      expect(ids.has(prof.mapId), `${f} mapId=${prof.mapId}`).toBe(true);
      seenMaps.add(prof.mapId);
    }
    // 四块都有角色归属。
    expect([...seenMaps].sort()).toEqual(["q_0_0", "q_0_1", "q_1_0", "q_1_1"]);
  });

  it("附加 config/vendors.json（Phase 3）", () => {
    const vp = path.join(outDir, "config", "vendors.json");
    expect(fs.existsSync(vp)).toBe(true);
    const vendors = JSON.parse(fs.readFileSync(vp, "utf-8"));
    expect(vendors.vendors && typeof vendors.vendors === "object").toBeTruthy();
  });
});
