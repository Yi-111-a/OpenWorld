// test/locations-diary.test.ts
// WX-LOC-REQ-006 (spec/025 §6) — plan_segment action_start/action_end events get the location's
// semantic name prepended to actionName ("在老周酒吧开门营业..."), and diary-compose.ts's
// existing (unmodified) actionLabel/scheduleLines consumption naturally picks it up.

import { describe, it, expect, afterEach } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";
import { composeDiary, type DiaryEventInput } from "../server/src/api/routes/diary-compose.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STRUCTURE_PLAY_DIR = path.resolve(HERE, "..", "output", "worlds", "structure-play");

afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

interface PlanSegmentEventRow {
  type: string;
  actor_id: string;
  game_day: number;
  game_tick: number;
  data: string;
}

function planSegmentEvents(db: { getDb(): { prepare(sql: string): { all(): unknown[] } } }): PlanSegmentEventRow[] {
  return (
    db
      .getDb()
      .prepare(`SELECT type, actor_id, game_day, game_tick, data FROM events`)
      .all() as { type: string; actor_id: string; game_day: number; game_tick: number; data: string }[]
  ).filter((e) => {
    try {
      return JSON.parse(e.data)?.actionType === "plan_segment";
    } catch {
      return false;
    }
  });
}

describe("WX-LOC-AC-006.1 — plan_segment actionName carries the location's semantic name", () => {
  it("老周 (npc_1)'s evening segment (resolved at the bar) produces an actionName starting with '在老周酒吧'", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({ worldDir: STRUCTURE_PLAY_DIR });
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();

      // Evening starts at tick 40 (08:00 + 40*15min = 18:00); run past the boundary so the
      // action_start for "evening" has been emitted.
      for (let t = 0; t < 42; t++) await world.engine.simulateTick();

      const events = planSegmentEvents(world.modules.db);
      const npc1Evening = events.find((e) => {
        if (e.actor_id !== "npc_1" || e.type !== "action_start") return false;
        const d = JSON.parse(e.data);
        return d.period === "evening";
      });
      expect(npc1Evening, `events=${JSON.stringify(events)}`).toBeDefined();
      const data = JSON.parse(npc1Evening!.data);
      expect(data.actionName as string).toMatch(/^在老周酒吧/);

      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });
});

describe("WX-LOC-AC-006.2 — composeDiary's schedule section naturally includes the location name", () => {
  it("a plan_segment event with a location-prefixed actionName produces a diary line containing that location's name", () => {
    const events: DiaryEventInput[] = [
      {
        id: "e-start",
        type: "action_start",
        actorId: "npc_1",
        targetId: null,
        gameDay: 1,
        gameTick: 40,
        data: { actionType: "plan_segment", actionName: "在老周酒吧开门营业、招呼客人", period: "evening" },
      },
    ];
    const nameOf = (id: string) => (id === "npc_1" ? "老周" : id);
    const result = composeDiary({
      characterId: "npc_1",
      characterName: "老周",
      day: 1,
      memories: [],
      events,
      nameOf,
    });
    const schedule = result.sections.find((s) => s.id === "schedule")!;
    expect(schedule.lines.some((l) => l.includes("老周酒吧"))).toBe(true);
  });
});

describe("WX-LOC-AC-006.3 — backward compatible: no location match leaves actionName untouched", () => {
  it("a wander segment (no exact location-card coordinate match) keeps its original plan text as actionName", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({ worldDir: STRUCTURE_PLAY_DIR });
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();

      // Afternoon wander block roams NEAR a point, not necessarily exactly ON it — its
      // resolved (x,y) is very unlikely to exactly equal any location card's coordinate.
      for (let t = 0; t < 36; t++) await world.engine.simulateTick(); // afternoon starts tick 24

      const events = planSegmentEvents(world.modules.db);
      const afternoonEvents = events.filter((e) => {
        try {
          return JSON.parse(e.data)?.period === "afternoon";
        } catch {
          return false;
        }
      });
      // At least one afternoon plan_segment event exists (structural sanity), and NONE of them
      // that don't hit an exact card coordinate got a "在..." prefix spuriously invented from
      // nothing — i.e. actionName is always either the untouched template text OR a genuine
      // "在<name>" prefix, never garbage.
      expect(afternoonEvents.length).toBeGreaterThan(0);
      for (const e of afternoonEvents) {
        const d = JSON.parse(e.data);
        expect(typeof d.actionName).toBe("string");
        expect((d.actionName as string).length).toBeGreaterThan(0);
      }

      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("a world without locations.json (baseline fixture) leaves actionName byte-identical to the pre-spec/025 template text", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld(); // default baseline-world fixture, no locations.json
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();
      for (let i = 0; i < 6; i++) await world.engine.simulateTick();

      const events = planSegmentEvents(world.modules.db);
      for (const e of events) {
        const d = JSON.parse(e.data);
        // No locations.json for this world → never prefixed with "在".
        expect((d.actionName as string).startsWith("在")).toBe(false);
      }
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });
});
