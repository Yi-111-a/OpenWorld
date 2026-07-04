// test/plan-density.test.ts
// WX-PLAN-REQ-011/012/013/014 (spec/019) — end-to-end interaction-density acceptance: run the
// REAL output/worlds/structure-play world (after the WX-PLAN-REQ-011 multi-anchor data change)
// through the actual engine (world.engine.simulateTick(), the same offline harness convention as
// test/plan-multimap.test.ts), and assert on the density signals the task targets:
//   1. Co-located NPCs (same map) no longer all sit at the single old (512,512) point — they
//      spread across the new named anchors.
//   2. At least one "convergence moment": two same-map NPCs end up within 200px of each other
//      at some point (the mechanical signature of REQ-012+REQ-013 working together).
//   3. Same-map NPC pairs accumulate ≥4 conversations across the run (mirrors the plan's
//      "每个 NPC 对话次数 ≥4" target for NPCs that actually HAVE a same-map peer to talk to).
//   4. Gate-off baseline is untouched (no brain activity at all).
//
// Tick budget: 40 ticks, staying WITHIN day 1 — structure-play's `config-loader.ts` resolves
// an unset `maxTicks`/`endTime` "open" scene to a 12-HOUR day (`Math.round(12*60/15) = 48`
// ticks/day, config-loader.ts:320), so 48 itself is already the day-boundary tick and crossing
// it triggers `runCycleTransition` → `createSnapshot` → `fs.copyFileSync(getDbPath(), ...)`,
// which the offline harness's `:memory:` SQLite DB cannot satisfy (pre-existing offline-harness
// limitation — the same reason test/plan-multimap.test.ts's OWN synthetic fixture sets an
// explicit `maxTicks: 96` to avoid the 48-tick default entirely). This test uses the REAL
// structure-play config as-is (not a synthetic fixture) so the 40-tick budget is deliberately
// conservative. The task's own manual self-verification step (see task report) exercises the
// REAL multi-day scenario against a live server with a real file-backed DB (via `skip-to-morning`
// ×2, which crosses day boundaries fine there) and confirms the same signals hold there too.
//
// Honesty note (recorded here + in the task report): structure-play currently has TWO maps
// with only a single resident NPC each (苏姐@cell_0_1, 铁锤@cell_1_1) — since start_conversation
// requires same-map co-location, those two NPCs cannot accumulate conversations WITHIN THIS
// FILE'S SCOPE (spec/019, REQ-011..014); assertion (3) is therefore scoped to the two 2-NPC maps
// (cell_0_0: 老周+小蕾, cell_1_0: 陈叔+阿海), which is where REQ-011..014 is mechanically
// exercised. This is a pre-existing world-population fact, not a regression introduced here.
//
// UPDATE (spec/023 §2, WX-PLAN-REQ-015): the isolation gap for 苏姐/铁锤 is no longer permanent —
// they now travel to the populated cell_0_0 during their evening segment (see the test below and
// test/plan-cross-map-convergence.test.ts for the full 2-game-day dialogue acceptance).

import { describe, it, expect, afterEach } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STRUCTURE_PLAY_DIR = path.resolve(HERE, "..", "output", "worlds", "structure-play");

const ONE_GAME_DAY_TICKS = 44; // stays within day 1 (48-tick day boundary); a few ticks past
// the 18:00 evening-period boundary (tick 40) so the wake-up-gated plan-follow move has landed.

afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

interface PosRow {
  id: string;
  x: number | null;
  y: number | null;
  mapId: string | null;
}

function positions(db: any): PosRow[] {
  return db
    .getDb()
    .prepare(`SELECT character_id as id, x, y, map_id as mapId FROM character_states`)
    .all() as PosRow[];
}

function dialogueEvents(db: any): { actorId: string; targetId: string | null; data: string }[] {
  return db
    .getDb()
    .prepare(`SELECT actor_id as actorId, target_id as targetId, data FROM events WHERE type = 'dialogue'`)
    .all() as { actorId: string; targetId: string | null; data: string }[];
}

describe("WX-PLAN-REQ-011/012/013 (spec/019) — real structure-play world, position spread", () => {
  it("AC-011/012 — after 1 game day, same-map NPCs are NOT all stuck at the single legacy (512,512) point", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({ worldDir: STRUCTURE_PLAY_DIR });
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();

      for (let i = 0; i < ONE_GAME_DAY_TICKS; i++) await world.engine.simulateTick();

      const pos = positions(world.modules.db);
      const placed = pos.filter((p) => p.x !== null && p.y !== null);
      expect(placed.length).toBeGreaterThan(0);

      // Group by map; at least one map with ≥2 placed NPCs must show non-identical positions
      // at SOME point across the run (checked via the final snapshot: if the final tick landed
      // both on the same anchor that's fine — REQ-013 WANTS convergence — but not every NPC on
      // that map should be pinned to the raw legacy point_0 coordinate (512,512) forever; the
      // new anchors (776,264 / 264,776 / etc, see spec/019 REQ-011 table) must appear).
      const legacyOnly = { x: 512, y: 512 };
      const nonLegacy = placed.filter((p) => !(p.x === legacyOnly.x && p.y === legacyOnly.y));
      expect(
        nonLegacy.length,
        `expected at least one NPC off the legacy (512,512) point; got ${JSON.stringify(placed)}`,
      ).toBeGreaterThan(0);

      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("AC-013 — convergence moment: some same-map pair ends within 200px of each other by day's end", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({ worldDir: STRUCTURE_PLAY_DIR });
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();

      for (let i = 0; i < ONE_GAME_DAY_TICKS; i++) await world.engine.simulateTick();

      const pos = positions(world.modules.db).filter((p) => p.x !== null && p.y !== null);
      const byMap = new Map<string, PosRow[]>();
      for (const p of pos) {
        const key = p.mapId ?? "-";
        if (!byMap.has(key)) byMap.set(key, []);
        byMap.get(key)!.push(p);
      }

      let foundConvergence = false;
      for (const [, rows] of byMap) {
        for (let i = 0; i < rows.length; i++) {
          for (let j = i + 1; j < rows.length; j++) {
            const dist = Math.hypot(rows[i].x! - rows[j].x!, rows[i].y! - rows[j].y!);
            if (dist < 200) foundConvergence = true;
          }
        }
      }
      expect(foundConvergence, `no same-map pair within 200px; positions=${JSON.stringify([...byMap])}`).toBe(true);
    } finally {
      world.teardown();
    }
  });
});

describe("WX-PLAN-REQ-014 (spec/019) — 2-NPC maps accumulate ≥4 conversations within 1 game day", () => {
  it("cell_0_0 (老周/npc_1 + 小蕾/npc_2) and cell_1_0 (陈叔/npc_3 + 阿海/npc_4) each log ≥4 dialogue turns per NPC", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({ worldDir: STRUCTURE_PLAY_DIR });
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();

      for (let i = 0; i < ONE_GAME_DAY_TICKS; i++) await world.engine.simulateTick();

      const dialogues = dialogueEvents(world.modules.db);
      const perActor = new Map<string, number>();
      for (const e of dialogues) perActor.set(e.actorId, (perActor.get(e.actorId) ?? 0) + 1);

      for (const id of ["npc_1", "npc_2", "npc_3", "npc_4"]) {
        expect(
          perActor.get(id) ?? 0,
          `${id} should have ≥4 dialogue-turn events within 1 game day (2-NPC map peer available)`,
        ).toBeGreaterThanOrEqual(4);
      }
    } finally {
      world.teardown();
    }
  });

  it("WX-PLAN-REQ-015 (spec/023 §2) — gap CLOSED: the two SINGLE-NPC maps (苏姐/cell_0_1, 铁锤/cell_1_1) now travel to an adjacent map during the evening convergence window instead of staying permanently isolated", async () => {
    // Historically (spec/019 scope) this test documented a structural gap: npc_5/npc_6 have no
    // same-map peer so start_conversation could never fire for them. spec/023 §2
    // (WX-PLAN-REQ-015) closes it by letting an isolated NPC travel to an adjacent map during
    // its evening segment. This file's OWN 44-tick single-day budget (comment above, staying
    // clear of the 48-tick day boundary) only reaches a few ticks into the evening window, which
    // is enough to observe the cross-map hop but not necessarily a full dialogue exchange on the
    // SAME day — the dedicated 2-game-day acceptance test for the dialogue outcome is
    // test/plan-cross-map-convergence.test.ts (mirrors this file's own note above about deferring
    // multi-day scenarios to a separate test). Here we assert the structural fact that matters at
    // this budget: at least one of the two previously-isolated NPCs has left ITS OWN original
    // home map (spec/025 §4 realign — pickCrossMapEveningTarget may deterministically send an
    // isolated NPC to EITHER adjacent map, including the OTHER previously-isolated NPC's home;
    // the original assertion conflated "still on ONE of the two isolated maps" with "hasn't
    // moved", which produces a false positive when npc_5 crosses INTO cell_1_1 — npc_5 clearly
    // left its own home (cell_0_1) even though cell_1_1 happens to also be in that same 2-element
    // set. Checking each NPC against its OWN original map removes that ambiguity; the actual
    // outcome (mutual dialogue once paired, however they paired up) is covered end-to-end by
    // test/plan-cross-map-convergence.test.ts's own realigned assertion below).
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({ worldDir: STRUCTURE_PLAY_DIR });
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();

      for (let i = 0; i < ONE_GAME_DAY_TICKS; i++) await world.engine.simulateTick();

      const rows = world.modules.db
        .getDb()
        .prepare(`SELECT character_id as id, map_id as mapId FROM character_states WHERE character_id IN ('npc_5','npc_6')`)
        .all() as { id: string; mapId: string | null }[];
      const ownHomeMap: Record<string, string> = { npc_5: "cell_0_1", npc_6: "cell_1_1" };
      const stillOnOwnHomeMap = rows.every((r) => r.mapId === ownHomeMap[r.id]);
      expect(
        stillOnOwnHomeMap,
        `expected npc_5 or npc_6 to have left ITS OWN home map by tick ${ONE_GAME_DAY_TICKS}; rows=${JSON.stringify(rows)}`,
      ).toBe(false);
    } finally {
      world.teardown();
    }
  });
});

describe("WX-PLAN-REQ-011..014 — gate off ⇒ zero brain activity (baseline untouched)", () => {
  it("gate off: structure-play world runs 12 ticks with zero brain-driven events/positions", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const world = await bootstrapOfflineWorld({ worldDir: STRUCTURE_PLAY_DIR });
    try {
      for (let i = 0; i < 12; i++) await world.engine.simulateTick();
      const pos = positions(world.modules.db);
      expect(pos.every((p) => p.x === null && p.y === null)).toBe(true);
      const dialogues = dialogueEvents(world.modules.db);
      expect(dialogues).toHaveLength(0);
    } finally {
      world.teardown();
    }
  });
});
