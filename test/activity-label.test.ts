// test/activity-label.test.ts
// WX-ACT-REQ-001/002 (spec/028) — "活小镇 NPC 可见活动状态": a display-only planActivityLabel
// field, independent of the legacy currentAction/currentActionTarget action-executor system.
//
//  (a) activityLabelFor is a total, pure lookup over the six ActivityTag values.
//  (b) character_states.plan_activity_label round-trips through the store (backward-compatible
//      default null on rows that never wrote it).
//  (c) planFollowMove (gate ON) writes the label from the NPC's current segment and it changes
//      as the segment/period changes; gate OFF leaves it null forever (byte-identical baseline).

import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";
import { activityLabelFor, type ActivityTag } from "../server/src/agent-brain/planning/index.js";

afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

let dbCounter = 0;
function dbPathFor(label: string): string {
  dbCounter++;
  return path.join(os.tmpdir(), `wx-activity-label-${label}-${Date.now()}-${dbCounter}.sqlite`);
}

describe("WX-ACT-REQ-001 — activityLabelFor (pure)", () => {
  it("AC-001a — returns a non-empty Chinese label for every ActivityTag", () => {
    const tags: ActivityTag[] = ["open_shop", "work", "trade", "socialize", "rest", "eat", "goal"];
    const expected: Record<ActivityTag, string> = {
      open_shop: "卖酒中",
      work: "忙着干活",
      trade: "张罗生意",
      socialize: "闲逛",
      rest: "歇着呢",
      eat: "吃饭中",
      goal: "为心事奔忙",
    };
    for (const tag of tags) {
      const label = activityLabelFor(tag);
      expect(typeof label).toBe("string");
      expect(label.length).toBeGreaterThan(0);
      expect(label).toBe(expected[tag]);
    }
  });
});

describe("WX-ACT-REQ-001 — character_states.plan_activity_label store round-trip", () => {
  it("AC-001b — backward-compatible default null; updateCharacterState round-trips; unrelated patches don't clobber it", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const id = world.characterManager.getAllProfiles()[0].id as string;

      // Never written → default null (fresh init row).
      expect(world.characterManager.getState(id).planActivityLabel ?? null).toBeNull();

      world.characterManager.updateState(id, { planActivityLabel: "卖酒中" });
      expect(world.characterManager.getState(id).planActivityLabel).toBe("卖酒中");

      // A patch that doesn't mention planActivityLabel must leave it untouched.
      world.characterManager.updateState(id, { curiosity: 42 });
      expect(world.characterManager.getState(id).planActivityLabel).toBe("卖酒中");

      // Explicit null clears it.
      world.characterManager.updateState(id, { planActivityLabel: null });
      expect(world.characterManager.getState(id).planActivityLabel).toBeNull();
    } finally {
      world.teardown();
    }
  });
});

describe("WX-ACT-REQ-002 — plan-follow writes/clears planActivityLabel (gate-dependent)", () => {
  it("AC-002a — gate ON: label matches the current segment's activityTag and changes as the segment changes", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();

      const id = world.characterManager.getAllProfiles()[0].id as string;
      const wm = world.worldManager;
      let time = wm.getCurrentTime();

      const planResult = await planningStep.ensureDailyPlan(id, world.characterManager, wm, time);
      expect(planResult).not.toBeNull();

      planningStep.planFollowMove(id, time, wm, 1);
      const seg0 = planningStep.currentSegment(planResult!.segments, time, wm);
      expect(seg0).not.toBeNull();
      expect(world.characterManager.getState(id).planActivityLabel).toBe(
        activityLabelFor(seg0!.activityTag),
      );

      // Advance tick-by-tick (bounded search) until the resolved segment's activityTag
      // actually changes — proves the label tracks the SCHEDULE, not a one-time write.
      let seg1 = seg0;
      let tick = time.tick;
      for (let i = 0; i < 500 && seg1?.activityTag === seg0?.activityTag; i++) {
        tick++;
        time = { day: time.day, tick };
        seg1 = planningStep.currentSegment(planResult!.segments, time, wm);
      }
      expect(seg1?.activityTag).not.toBe(seg0?.activityTag);

      planningStep.planFollowMove(id, time, wm, 1);
      expect(world.characterManager.getState(id).planActivityLabel).toBe(
        activityLabelFor(seg1!.activityTag),
      );
    } finally {
      world.teardown();
    }
  });

  it("AC-002c — gate OFF: plan_activity_label stays null across ticks (baseline byte-identical)", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const world = await bootstrapOfflineWorld();
    try {
      for (let i = 0; i < 6; i++) await world.engine.simulateTick();
      const rows = world.modules.db
        .getDb()
        .prepare(`SELECT plan_activity_label FROM character_states`)
        .all() as { plan_activity_label: string | null }[];
      expect(rows.every((r) => r.plan_activity_label === null)).toBe(true);
    } finally {
      world.teardown();
    }
  });

  it("AC-002a (integration) — gate ON over a full day of ticks: only known labels observed, and it actually varies", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    // Crosses the day boundary (day-end snapshot), which requires a real file-backed DB
    // (snapshot-store copies the DB file; :memory: has no file to copy — WX-EXP-REQ-001 pattern).
    const dbPath = dbPathFor("full-day");
    const world = await bootstrapOfflineWorld({ dbPath });
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();

      const KNOWN = new Set(["卖酒中", "忙着干活", "张罗生意", "闲逛", "歇着呢", "吃饭中"]);
      const seen = new Set<string>();
      const TICKS = 96; // one full scene day, crossing all five periods
      for (let i = 0; i < TICKS; i++) {
        await world.engine.simulateTick();
        const rows = world.modules.db
          .getDb()
          .prepare(`SELECT plan_activity_label FROM character_states WHERE plan_activity_label IS NOT NULL`)
          .all() as { plan_activity_label: string }[];
        for (const r of rows) seen.add(r.plan_activity_label);
      }

      expect(seen.size).toBeGreaterThan(0);
      for (const label of seen) expect(KNOWN.has(label)).toBe(true);
      // Proves the field tracks the changing schedule rather than being pinned to one value.
      expect(seen.size).toBeGreaterThanOrEqual(2);
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
      fs.rmSync(dbPath, { force: true });
    }
  });
});
