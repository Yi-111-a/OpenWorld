// test/locations-return-trip.test.ts
// WX-LOC-REQ-007 (spec/025 §7) — cross-map RETURN trip: spec/023's evening convergence sends
// isolated NPCs to an adjacent map (one-way, by design), and spec/025's per-map plan resolution
// meant they never came back — each new day's plan was rebuilt against the CURRENT (wrong) map,
// where per-map-local point ids ("point_0") silently matched a DIFFERENT building (真机 day-12
// finding: all 6 NPCs accumulated on cell_0_0, 苏姐 standing at the bar, 铁锤 at 小蕾's
// workshop). The fix: morning/night plan-follow produces a cross-map return hop (REUSING the
// same travel channel evening convergence uses) whenever the NPC is off its own home map.
//
// Repro-first (coordinator instruction): the end-to-end test below FAILS on the pre-fix code
// (npc_5/npc_6 stranded off-map at day 2/3 mornings) and passes with the return trip.

import { describe, it, expect, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pickCrossMapReturnHop } from "../server/src/agent-brain/planning/cross-map.js";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STRUCTURE_PLAY_DIR = path.resolve(HERE, "..", "output", "worlds", "structure-play");

afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

let dbCounter = 0;
function dbPathFor(label: string): string {
  dbCounter++;
  return path.join(os.tmpdir(), `wx-return-${label}-${Date.now()}-${dbCounter}.sqlite`);
}

// The real structure-play mapGraph edges (bidirectional pairs, world.json).
const EDGES = [
  { fromMapId: "cell_0_0", toMapId: "cell_0_1" },
  { fromMapId: "cell_0_1", toMapId: "cell_0_0" },
  { fromMapId: "cell_0_0", toMapId: "cell_1_0" },
  { fromMapId: "cell_1_0", toMapId: "cell_0_0" },
  { fromMapId: "cell_0_1", toMapId: "cell_1_1" },
  { fromMapId: "cell_1_1", toMapId: "cell_0_1" },
  { fromMapId: "cell_1_0", toMapId: "cell_1_1" },
  { fromMapId: "cell_1_1", toMapId: "cell_1_0" },
];

describe("WX-LOC-AC-007.1 — pickCrossMapReturnHop (pure)", () => {
  it("already on the home map → null (no travel)", () => {
    expect(pickCrossMapReturnHop("cell_0_0", "cell_0_0", EDGES)).toBeNull();
  });

  it("home map directly adjacent → hop straight to it", () => {
    expect(pickCrossMapReturnHop("cell_0_0", "cell_0_1", EDGES)).toBe("cell_0_1");
    expect(pickCrossMapReturnHop("cell_1_1", "cell_0_1", EDGES)).toBe("cell_0_1");
  });

  it("home map diagonal (2 hops) → deterministic first hop on a shortest path", () => {
    // cell_0_0 → cell_1_1: shortest paths via cell_0_1 or cell_1_0 — deterministic pick
    // (sorted neighbour order), must be one of the two and stable across calls.
    const a = pickCrossMapReturnHop("cell_0_0", "cell_1_1", EDGES);
    const b = pickCrossMapReturnHop("cell_0_0", "cell_1_1", EDGES);
    expect(a).toBe(b);
    expect(["cell_0_1", "cell_1_0"]).toContain(a);
  });

  it("no path (isolated subgraph) → null, never throws", () => {
    expect(pickCrossMapReturnHop("cell_0_0", "ghost_map", EDGES)).toBeNull();
    expect(pickCrossMapReturnHop("cell_0_0", "cell_0_1", [])).toBeNull();
  });

  it("null/empty home map → null", () => {
    expect(pickCrossMapReturnHop("cell_0_0", null, EDGES)).toBeNull();
    expect(pickCrossMapReturnHop("cell_0_0", undefined, EDGES)).toBeNull();
    expect(pickCrossMapReturnHop("cell_0_0", "", EDGES)).toBeNull();
  });
});

describe("WX-LOC-AC-007.2 — end-to-end: NPCs return to their own map each morning (repro of the day-12 accumulation bug)", () => {
  it("3 game days: at day 2 and day 3 mid-morning, every NPC is on its OWN profile map (no one stranded on the bar map)", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({
      worldDir: STRUCTURE_PLAY_DIR,
      dbPath: dbPathFor("three-days"),
    });
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();

      const HOME_MAP: Record<string, string> = {
        npc_1: "cell_0_0",
        npc_2: "cell_0_0",
        npc_3: "cell_1_0",
        npc_4: "cell_1_0",
        npc_5: "cell_0_1",
        npc_6: "cell_1_1",
      };

      const TICKS_PER_DAY = 48;
      const MORNING_CHECK_TICK = 8; // 10:00 — well into morning, enough ticks for a 2-hop return

      const mapsAtMorning: Record<number, Record<string, string | null>> = {};

      for (let day = 1; day <= 3; day++) {
        for (let t = 0; t < TICKS_PER_DAY; t++) {
          await world.engine.simulateTick();
          if (t === MORNING_CHECK_TICK && day >= 2) {
            const rows = world.modules.db
              .getDb()
              .prepare(`SELECT character_id as id, map_id as mapId FROM character_states`)
              .all() as { id: string; mapId: string | null }[];
            mapsAtMorning[day] = Object.fromEntries(rows.map((r) => [r.id, r.mapId]));
          }
        }
      }

      for (const day of [2, 3]) {
        const snapshot = mapsAtMorning[day];
        expect(snapshot, `day ${day} snapshot captured`).toBeDefined();
        for (const [npcId, homeMap] of Object.entries(HOME_MAP)) {
          expect(
            snapshot[npcId],
            `day ${day} morning: ${npcId} should be back on its own map ${homeMap}; snapshot=${JSON.stringify(snapshot)}`,
          ).toBe(homeMap);
        }
      }

      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("evening convergence itself is preserved: an isolated NPC still leaves its map during some evening across 2 days", async () => {
    // Guard against over-fixing: the RETURN trip must not suppress the spec/023 evening
    // convergence (going out at night is the feature; not coming home was the bug).
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({
      worldDir: STRUCTURE_PLAY_DIR,
      dbPath: dbPathFor("evening-preserved"),
    });
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();

      const TICKS_PER_DAY = 48;
      for (let i = 0; i < TICKS_PER_DAY * 2; i++) await world.engine.simulateTick();

      const movementEvents = world.modules.db
        .getDb()
        .prepare(
          `SELECT actor_id as actorId, data FROM events WHERE type='movement' AND actor_id IN ('npc_5','npc_6')`,
        )
        .all() as { actorId: string; data: string }[];
      const crossedAway = movementEvents.some((e) => {
        try {
          const d = JSON.parse(e.data);
          return d.crossMap === true;
        } catch {
          return false;
        }
      });
      expect(
        crossedAway,
        `expected npc_5 or npc_6 to still leave its map during an evening; events=${JSON.stringify(movementEvents)}`,
      ).toBe(true);

      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });
});
