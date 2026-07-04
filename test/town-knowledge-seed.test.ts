// test/town-knowledge-seed.test.ts
// WX-LOC-REQ-005 — one-time "town common sense" memory seeding: the pure seedTownCommonSense
// function (unit level, mocked MemorySeeder) + the WX_AGENT_BRAIN-gated end-to-end wiring
// (real structure-play world via ensureDailyPlan).

import { describe, it, expect, afterEach } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  seedTownCommonSense,
  townCommonSenseContent,
  TOWN_COMMON_SENSE_TAG,
  type LocationCard,
  type MemorySeeder,
} from "../server/src/core/locations.js";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STRUCTURE_PLAY_DIR = path.resolve(HERE, "..", "output", "worlds", "structure-play");

afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

/** A tiny in-memory MemorySeeder + reader, standing in for MemoryManager + memory-store. */
function fakeMemoryWorld() {
  const written: {
    characterId: string;
    type: string;
    content: string;
    importance: number;
    tags: string[];
    relatedLocation?: string;
  }[] = [];
  const seeder: MemorySeeder = {
    addMemory(params) {
      written.push({
        characterId: params.characterId,
        type: params.type,
        content: params.content,
        importance: params.importance,
        tags: params.tags ?? [],
        relatedLocation: params.relatedLocation,
      });
      return { id: `mem_${written.length}` };
    },
  };
  return { seeder, written };
}

function cards20(): LocationCard[] {
  const out: LocationCard[] = [];
  for (let i = 0; i < 19; i++) {
    out.push({
      id: `loc_${String(i).padStart(2, "0")}`,
      name: `地点${i}`,
      kind: "street",
      purpose: `功能描述${i}`,
      owner: null,
      openHours: [],
      mapId: "m1",
      x: i,
      y: i,
    });
  }
  out.push({
    id: "home_npc_x",
    name: "npc_x的家",
    kind: "home",
    purpose: "睡觉的地方",
    owner: "npc_x",
    openHours: ["night"],
    mapId: "m1",
    x: 999,
    y: 999,
  });
  return out; // 19 non-home + 1 home = 20 total
}

describe("WX-LOC-AC-005.1 — seedTownCommonSense writes one memory per non-home card", () => {
  it("returns 19 for a fresh NPC + 19 non-home cards (20 total minus own home)", () => {
    const { seeder, written } = fakeMemoryWorld();
    const cards = cards20();
    const count = seedTownCommonSense("npc_x", cards, seeder, "home_npc_x", { day: 1, tick: 0 });
    expect(count).toBe(19);
    expect(written).toHaveLength(19);
    // Never writes a memory for the NPC's own home.
    expect(written.some((w) => w.relatedLocation === "home_npc_x")).toBe(false);
  });

  it("content/importance/tags/relatedLocation match the deterministic template exactly", () => {
    const { seeder, written } = fakeMemoryWorld();
    const cards: LocationCard[] = [
      {
        id: "cell_0_0_point_0",
        name: "老周酒吧",
        kind: "bar",
        purpose: "喝酒聚餐、打听消息的地方，店主是老周",
        owner: "npc_1",
        openHours: ["evening", "night"],
        mapId: "cell_0_0",
        x: 512,
        y: 512,
      },
    ];
    seedTownCommonSense("npc_2", cards, seeder, null, { day: 1, tick: 0 });
    expect(written).toHaveLength(1);
    const w = written[0];
    expect(w.characterId).toBe("npc_2");
    expect(w.type).toBe("observation");
    expect(w.content).toBe(townCommonSenseContent(cards[0]));
    expect(w.content).toBe("【老周酒吧】是喝酒聚餐、打听消息的地方，店主是老周");
    expect(w.importance).toBe(3);
    expect(w.tags).toEqual([TOWN_COMMON_SENSE_TAG]);
    expect(w.relatedLocation).toBe("cell_0_0_point_0");
  });

  it("empty card list → returns 0, writes nothing", () => {
    const { seeder, written } = fakeMemoryWorld();
    const count = seedTownCommonSense("npc_x", [], seeder, null, { day: 1, tick: 0 });
    expect(count).toBe(0);
    expect(written).toHaveLength(0);
  });

  it("addMemory throwing for one card does not abort seeding the rest", () => {
    const written: string[] = [];
    let calls = 0;
    const seeder: MemorySeeder = {
      addMemory(params) {
        calls++;
        if (calls === 2) throw new Error("boom");
        written.push(params.relatedLocation ?? "?");
        return {};
      },
    };
    const cards: LocationCard[] = [
      { id: "a", name: "A", kind: "street", purpose: "p", owner: null, openHours: [], mapId: "m1", x: 1, y: 1 },
      { id: "b", name: "B", kind: "street", purpose: "p", owner: null, openHours: [], mapId: "m1", x: 2, y: 2 },
      { id: "c", name: "C", kind: "street", purpose: "p", owner: null, openHours: [], mapId: "m1", x: 3, y: 3 },
    ];
    expect(() => seedTownCommonSense("npc_x", cards, seeder, null, { day: 1, tick: 0 })).not.toThrow();
    expect(written).toEqual(["a", "c"]); // "b" (2nd call) threw, skipped, rest proceeded
  });
});

describe("WX-LOC-AC-005.2 — idempotent: a real character-manager-backed re-invocation writes nothing new", () => {
  it("calling ensureDailyPlan twice across two game days does not duplicate town_common_sense memories", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({ worldDir: STRUCTURE_PLAY_DIR });
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();
      const wm = world.worldManager;
      const time0 = wm.getCurrentTime();

      await planningStep.ensureDailyPlan("npc_1", world.characterManager, wm, time0);
      // Read directly via the memory store module (same process, same DB).
      const memoryStore = await import("../server/src/store/memory-store.js");
      const afterFirst = memoryStore
        .getMemoriesByCharacter("npc_1")
        .filter((m) => m.tags.includes("town_common_sense"));
      expect(afterFirst.length).toBeGreaterThan(0);

      // Force the day-scoped plan cache to allow ensureDailyPlan to run again by resetting only
      // the planning cache (not the town-knowledge seeding cache) — the per-character seeding
      // cache inside town-knowledge.ts + the memory-tag dedup inside seedTownCommonSense are what
      // we're testing for idempotency here, so we deliberately do NOT call
      // __resetTownKnowledgeCacheForTests.
      planningStep.__resetPlanningCacheForTests(); // NOTE: this ALSO resets town-knowledge cache
      // (by design, mirrors production world-reload semantics) — so re-assert idempotency comes
      // from the memory-tag dedup inside seedTownCommonSense itself, which is the deeper
      // guarantee (WX-LOC-REQ-005's own stated double-defence).
      await planningStep.ensureDailyPlan("npc_1", world.characterManager, wm, time0);
      const afterSecond = memoryStore
        .getMemoriesByCharacter("npc_1")
        .filter((m) => m.tags.includes("town_common_sense"));
      expect(afterSecond.length).toBe(afterFirst.length);
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });
});

describe("WX-LOC-AC-005.4 — gate off: WX_AGENT_BRAIN!=='1' means zero town_common_sense memories, ever", () => {
  it("running several ticks with the gate off writes no town_common_sense memories for any NPC", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const world = await bootstrapOfflineWorld({ worldDir: STRUCTURE_PLAY_DIR });
    try {
      for (let i = 0; i < 12; i++) await world.engine.simulateTick();
      const memoryStore = await import("../server/src/store/memory-store.js");
      for (const profile of world.characterManager.getAllProfiles()) {
        const seeded = memoryStore
          .getMemoriesByCharacter(profile.id)
          .filter((m) => m.tags.includes("town_common_sense"));
        expect(seeded, `npcId=${profile.id}`).toHaveLength(0);
      }
    } finally {
      world.teardown();
    }
  });
});

describe("WX-LOC-AC-005.5 — gate on, end-to-end: all 6 real NPCs get seeded (19 cards each, minus own home)", () => {
  it("after >=1 tick with the gate on, every NPC has exactly 19 town_common_sense memories", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({ worldDir: STRUCTURE_PLAY_DIR });
    try {
      for (let i = 0; i < 4; i++) await world.engine.simulateTick();
      const memoryStore = await import("../server/src/store/memory-store.js");
      for (const profile of world.characterManager.getAllProfiles()) {
        const seeded = memoryStore
          .getMemoriesByCharacter(profile.id)
          .filter((m) => m.tags.includes("town_common_sense"));
        expect(seeded, `npcId=${profile.id}`).toHaveLength(19);
        expect(seeded.every((m) => m.importance === 3)).toBe(true);
        expect(seeded.every((m) => m.type === "observation")).toBe(true);
      }
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });
});
