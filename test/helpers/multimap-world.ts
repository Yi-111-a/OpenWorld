// test/helpers/multimap-world.ts
// WX-PLAN-REQ-009 — builds a TEMPORARY multi-map world dir structurally equivalent to
// output/worlds/structure-play (the real world where the coordinate-degeneration bug was
// found): maps[] of 2×2 cells, each 1024×1024 px (64×64 grid, tile 16) with exactly ONE
// per-map mainAreaPoint at (512,512); TOP-LEVEL world.json has NO worldSize, NO
// mainAreaPoints, NO locations and there is NO root map/06-final.tmj — so
// worldManager.getWorldSize() === null and hasMainAreaPointGraph() === false, exactly the
// degenerate inputs of the smoke-test bug. Characters carry mapId spread across the cells.
//
// The dir is created under the OS temp dir and cleaned by the caller.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface MultimapWorldOpts {
  /** Character specs: id/role/mapId. */
  characters?: { id: string; role: string; mapId: string }[];
  /**
   * WX-EXP-REQ-001（活小镇第三步实验 harness）：开启多游戏日循环（scene.multiDay.enabled=true）。
   * 缺省 false（既有坐标退化复现测试零变化）。涌现实验需要推进 ≥2 游戏日，须开启。
   */
  multiDay?: boolean;
  /**
   * WX-EXP-REQ-003：出生关系种子（写 `config/relationships.json`，spec/020 §2 契约，
   * 由 relationship-store.seedFromWorldConfig 加载）。缺省不写文件（既有测试零变化）。
   */
  relationships?: Array<{
    fromId: string;
    toId: string;
    label: string;
    fixed?: boolean;
    affinity?: number;
    familiarity?: number;
  }>;
}

const DEFAULT_CHARS = [
  { id: "npc_a", role: "酒吧老板", mapId: "cell_0_0" },
  { id: "npc_b", role: "夜市摊主", mapId: "cell_0_1" },
  { id: "npc_c", role: "驳船船工", mapId: "cell_1_0" },
  { id: "npc_d", role: "船坞工头", mapId: "cell_1_1" },
];

/** Create the temp world dir; returns its path. Caller removes it (rmSync recursive). */
export function createMultimapWorldDir(opts: MultimapWorldOpts = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-multimap-world-"));
  const cfgDir = path.join(dir, "config");
  const charDir = path.join(cfgDir, "characters");
  fs.mkdirSync(charDir, { recursive: true });

  const cells = ["cell_0_0", "cell_0_1", "cell_1_0", "cell_1_1"];
  const maps = cells.map((id) => ({
    id,
    name: id,
    locations: [{ id: "main_area", name: `${id} 主街` }],
    mainAreaPoints: [
      { id: "point_0", name: "point_0", x: 512, y: 512, adjacentPointIds: [] },
    ],
    worldSize: { width: 1024, height: 1024, tileSize: 16, gridWidth: 64, gridHeight: 64 },
    assets: {}, // no walkableGrid → isPixelWalkable = boundary-only (like a fully open map)
  }));

  // Mirrors structure-play: NO top-level worldSize / mainAreaPoints / locations.
  const world = {
    worldName: "测试多图城",
    worldDescription: "多图坐标退化复现 fixture（结构同 structure-play）",
    contentLanguage: "zh",
    scene: { sceneType: "open", startTime: "08:00", tickDurationMinutes: 15 },
    worldActions: [],
    maps,
    mapGraph: [],
  };
  fs.writeFileSync(path.join(cfgDir, "world.json"), JSON.stringify(world, null, 2));

  // maxTicks 96（显式 24h）：真实 structure-play 为 open 默认 48 tick/日；这里拉长到 96 使
  // ≥48 tick 的复现跑不撞日界（:memory: 库无法做跨日快照，且 bug 与日长无关）。
  const scene = {
    sceneType: "open",
    startTime: "08:00",
    tickDurationMinutes: 15,
    maxTicks: 96,
    displayFormat: "modern",
    description: "多图 fixture 的一天。",
    multiDay: {
      enabled: opts.multiDay === true,
      endOfDayText: "",
      newDayText: "",
      nextDayStartTime: "08:00",
    },
  };
  fs.writeFileSync(path.join(cfgDir, "scene.json"), JSON.stringify(scene, null, 2));

  const chars = opts.characters ?? DEFAULT_CHARS;
  for (const c of chars) {
    const profile = {
      id: c.id,
      name: c.id,
      role: c.role,
      nickname: c.id,
      startPosition: "main_area",
      mapId: c.mapId,
      backstory: "测试角色。",
      coreMotivation: "过好每一天",
      coreValues: ["平和"],
      speakingStyle: "简短",
      fears: [],
      preferredLocations: [],
      preferredActivities: [],
      socialStyle: "introvert_selective",
      extraversionLevel: 0,
      intuitionLevel: 0,
      skills: [],
      writeDiary: false,
      fourthWallCandidate: false,
      tags: [],
      initialMemories: [],
    };
    fs.writeFileSync(path.join(charDir, `${c.id}.json`), JSON.stringify(profile, null, 2));
  }

  if (opts.relationships && opts.relationships.length > 0) {
    fs.writeFileSync(
      path.join(cfgDir, "relationships.json"),
      JSON.stringify(opts.relationships, null, 2),
    );
  }

  return dir;
}
