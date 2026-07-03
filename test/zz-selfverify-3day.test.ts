// TEMP self-verification (deleted after run): WX_AGENT_BRAIN=1 WX_OFFLINE=1, 3 game days on the
// real structure-play world. Extract: director-injected events, 苏姐/铁锤 cross-map movements,
// dialogue counts. Offline harness only — no server, no ports.
import { describe, it, expect, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STRUCTURE_PLAY_DIR = path.resolve(HERE, "..", "output", "worlds", "structure-play");

afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

describe("self-verify 3-day run", () => {
  it("runs 3 game days and extracts director/cross-map/dialogue evidence", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const dbPath = path.join(os.tmpdir(), `wx-selfverify-${Date.now()}.sqlite`);
    const world = await bootstrapOfflineWorld({ worldDir: STRUCTURE_PLAY_DIR, dbPath });
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();

      const TICKS_PER_DAY = 48;
      for (let i = 0; i < TICKS_PER_DAY * 3; i++) await world.engine.simulateTick();
      const db = world.modules.db.getDb();

      const directorEvents = db
        .prepare(`SELECT game_day, game_tick, location, data, tags FROM events WHERE type='event_triggered' AND tags LIKE '%director%'`)
        .all();
      console.log("=== DIRECTOR EVENTS ===");
      for (const e of directorEvents) console.log(JSON.stringify(e));

      const directorMemories = db
        .prepare(`SELECT character_id, content, importance FROM memories WHERE tags LIKE '%director%'`)
        .all();
      console.log("=== DIRECTOR MEMORIES ===", (directorMemories as unknown[]).length, "rows");
      for (const m of (directorMemories as any[]).slice(0, 8)) console.log(JSON.stringify(m));

      const crossings = db
        .prepare(`SELECT actor_id, game_day, game_tick, data FROM events WHERE type='movement' AND data LIKE '%crossMap%' ORDER BY game_day, game_tick`)
        .all();
      console.log("=== CROSS-MAP MOVEMENTS ===");
      for (const c of crossings) console.log(JSON.stringify(c));

      const finalPos = db
        .prepare(`SELECT character_id, map_id FROM character_states WHERE character_id IN ('npc_5','npc_6')`)
        .all();
      console.log("=== FINAL POSITIONS npc_5/npc_6 ===", JSON.stringify(finalPos));

      const dialogueCounts = db
        .prepare(`SELECT actor_id, COUNT(*) as n FROM events WHERE type='dialogue' GROUP BY actor_id ORDER BY actor_id`)
        .all();
      console.log("=== DIALOGUE EVENT COUNTS PER ACTOR ===", JSON.stringify(dialogueCounts));

      const dramaByDay = db
        .prepare(`SELECT game_day, ROUND(AVG(COALESCE(dram_score,0)),2) as avgDrama, COUNT(*) as n FROM events GROUP BY game_day ORDER BY game_day`)
        .all();
      console.log("=== AVG DRAMA PER DAY ===", JSON.stringify(dramaByDay));

      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  }, 300_000);
});
