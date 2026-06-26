import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initDatabase, closeDb } from "../server/src/store/db.js";
import { reloadConfigs } from "../server/src/utils/config-loader.js";
import { __resetControlColumnCacheForTests, updateCharacterState } from "../server/src/store/character-state-store.js";
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { buildPerception } from "../server/src/simulation/perceiver.js";
import { designMultiMapWorld } from "../orchestrator/src/multi-map-designer.mjs";
import { writeMultiMapWorld } from "../generators/map/src/multi-map-runner.mjs";

// WX-MAP-REQ-006 / WX-MAP-TEST-006 — 模拟以 mapId 为作用域：同 location 但跨图的角色互不感知。

let wm: WorldManager;
let cm: CharacterManager;
let worldDir: string;

const A = "npc_main_street_2"; // 陈阿狗：main_street, main_area
const SAME_MAP = "npc_main_street_1"; // 李半仙：main_street, main_area
const CROSS_MAP = "npc_yamen_1"; // 张三：yamen, main_area

beforeAll(async () => {
  worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-scope-"));
  const design = await designMultiMapWorld("宋朝汴京：主街连衙门");
  await writeMultiMapWorld(design, worldDir);

  initDatabase(":memory:");
  __resetControlColumnCacheForTests();
  reloadConfigs();
  wm = new WorldManager();
  wm.initialize(worldDir);
  cm = new CharacterManager(wm);
  cm.initialize();
});

afterAll(() => {
  closeDb();
  try {
    fs.rmSync(worldDir, { recursive: true, force: true });
  } catch {
    // best effort
  }
});

describe("perceiver 多地图作用域", () => {
  it("同图同位角色可被感知；跨图同位角色不可被感知", () => {
    const perception = buildPerception(A, wm, cm, { day: 1, tick: 0 });
    const seen = perception.charactersHere.map((c) => c.id);
    expect(seen).toContain(SAME_MAP); // 同为 main_street
    expect(seen).not.toContain(CROSS_MAP); // 张三在 yamen，跨图不可见
  });

  it("把跨图角色移到同一图后即可被感知", () => {
    updateCharacterState(CROSS_MAP, { mapId: "main_street", location: "main_area" });
    const perception = buildPerception(A, wm, cm, { day: 1, tick: 0 });
    const seen = perception.charactersHere.map((c) => c.id);
    expect(seen).toContain(CROSS_MAP);
  });
});
