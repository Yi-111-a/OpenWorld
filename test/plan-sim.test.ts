// test/plan-sim.test.ts
// WX-PLAN-REQ-005 / -006 — wake-up throttle wired into stepAiBrain, subscription filtering,
// and the HARD red line: gate OFF ⇒ behaviour byte-identical (baseline unchanged).
//
// Offline full-engine harness (bootstrapOfflineWorld). The wake-up call budget is measured
// via a mock DailyPlanClient + a mock decide client injected into stepAiBrain directly (we
// call stepAiBrain, not simulateTick, to inject deps — simulateTick wires the offline path).

import { describe, it, expect, afterEach } from "vitest";
import { bootstrapOfflineWorld, runOfflineSimulation } from "./helpers/world-harness.js";
import {
  subscriptionFor,
  filterPerceivedEvents,
} from "../server/src/agent-brain/planning/index.js";

afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

describe("WX-PLAN-REQ-006 — subscription + perceived-event filtering (pure)", () => {
  it("AC-006.1/.2 — keeps events at subscribed locations or involving self; prunes the rest", () => {
    const sub = subscriptionFor("npc_1", "market", "bar", []);
    expect(sub.locations.has("market")).toBe(true);
    expect(sub.locations.has("bar")).toBe(true);
    expect(sub.characterIds.has("npc_1")).toBe(true);

    const events = [
      { actorId: "npc_2", targetId: "npc_3", location: "market" }, // kept (location)
      { actorId: "npc_1", targetId: "npc_9", location: "far_away" }, // kept (self actor)
      { actorId: "npc_9", targetId: "npc_1", location: "far_away" }, // kept (self target)
      { actorId: "npc_5", targetId: "npc_6", location: "docks" }, // pruned
    ];
    const kept = filterPerceivedEvents(events, sub);
    expect(kept).toHaveLength(3);
    expect(kept).not.toContainEqual(events[3]);
  });

  it("AC-006.3 — relationship hook: relatedCharacterIds widens the set (behaviour-equivalent when empty)", () => {
    const empty = subscriptionFor("npc_1", "market", null, []);
    const withKin = subscriptionFor("npc_1", "market", null, ["npc_2"]);
    expect(empty.characterIds.has("npc_2")).toBe(false);
    expect(withKin.characterIds.has("npc_2")).toBe(true);
    const ev = [{ actorId: "npc_2", targetId: null, location: "elsewhere" }];
    expect(filterPerceivedEvents(ev, empty)).toHaveLength(0);
    expect(filterPerceivedEvents(ev, withKin)).toHaveLength(1);
  });
});

describe("WX-PLAN-REQ-005 — gate OFF baseline is byte-identical (HARD red line)", () => {
  it("gate off: same seed twice → identical events + character snapshots, zero fetch", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const a = await runOfflineSimulation({ ticks: 6, seed: 12345 });
    const b = await runOfflineSimulation({ ticks: 6, seed: 12345 });
    expect(a.fetchCalls).toBe(0);
    expect(b.fetchCalls).toBe(0);
    expect(b.events).toEqual(a.events);
    expect(b.characters).toEqual(a.characters);
  });

  it("gate off: daily_plan column stays null (planner never invoked)", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const world = await bootstrapOfflineWorld();
    try {
      for (let i = 0; i < 4; i++) await world.engine.simulateTick();
      const rows = world.modules.db
        .getDb()
        .prepare(`SELECT daily_plan FROM character_states`)
        .all() as { daily_plan: string | null }[];
      expect(rows.every((r) => r.daily_plan === null)).toBe(true);
    } finally {
      world.teardown();
    }
  });
});

describe("WX-PLAN-REQ-002/005 — gate ON: plans persisted, wake-up throttles deliberation", () => {
  it("gate on offline: NPCs get a persisted daily_plan; deterministic across two runs", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const { __resetPlanningCacheForTests } = await import(
        "../server/src/agent-brain/planning-step.js"
      );
      __resetPlanningCacheForTests();

      for (let i = 0; i < 4; i++) await world.engine.simulateTick();
      const rows = world.modules.db
        .getDb()
        .prepare(`SELECT character_id, daily_plan FROM character_states`)
        .all() as { character_id: string; daily_plan: string | null }[];
      // At least one NPC has a persisted plan (offline template).
      const planned = rows.filter((r) => r.daily_plan !== null);
      expect(planned.length).toBeGreaterThan(0);
      // Each persisted plan parses to 5 items.
      for (const r of planned) {
        const plan = JSON.parse(r.daily_plan!);
        expect(plan.items).toHaveLength(5);
      }
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("AC-002.3/-005.2 — online daily_plan called at most once per NPC per game day (mock count)", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();
      const { stepAiBrain } = await import("../server/src/agent-brain/step.js");

      const ids = world.characterManager.getAllProfiles().map((p: { id: string }) => p.id);

      // Mock personalisation client: counts each daily_plan call, returns a valid unchanged plan.
      let planCalls = 0;
      const dailyPlanClient = {
        personalize: async (params: { template: { items: unknown[] } }) => {
          planCalls++;
          return params.template.items; // valid (unchanged) → passes validation
        },
      };

      // Drive stepAiBrain many times WITHIN one game day (game time does not advance the day
      // because we never call runCycleTransition). ensureDailyPlan must be idempotent per day →
      // exactly one personalisation call per NPC across all ticks of the day.
      const ticksWithinDay = 20;
      for (let t = 0; t < ticksWithinDay; t++) {
        await stepAiBrain(ids, {
          characterManager: world.characterManager,
          worldManager: world.worldManager,
          dialogueGenerator: world.dialogueGenerator,
          dailyPlanClient,
        });
      }

      // At most one per NPC per day → ≤ number of NPCs, and far under the 250/day budget.
      expect(planCalls).toBeLessThanOrEqual(ids.length);
      expect(planCalls).toBe(ids.length); // idempotent: exactly one per NPC this day
      expect(planCalls).toBeLessThanOrEqual(250);
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("AC-005.3 — shouldDeliberate throttles: not every tick triggers deliberation", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();

      const id = world.characterManager.getAllProfiles()[0].id as string;
      const wm = world.worldManager;
      const time0 = wm.getCurrentTime();

      // Before a plan exists → deliberate is allowed (ensureDailyPlan will run).
      expect(planningStep.shouldDeliberate(id, time0, wm)).toBe(true);

      // Establish a plan (schedules the next wake at the next period boundary).
      await planningStep.ensureDailyPlan(id, world.characterManager, wm, time0);

      // Immediately after (still same tick, not interrupted) → should NOT deliberate again.
      expect(planningStep.shouldDeliberate(id, time0, wm, false)).toBe(false);
      // An interruption forces deliberation regardless of the wake schedule.
      expect(planningStep.shouldDeliberate(id, time0, wm, true)).toBe(true);
    } finally {
      world.teardown();
    }
  });
});
