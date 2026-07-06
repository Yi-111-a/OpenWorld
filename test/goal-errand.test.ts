// test/goal-errand.test.ts
// WX-PLAN-REQ-016 (spec/016) — 个人目标驱动的「奔忙」日程段.
//
//  (a) shouldPursueGoalToday: pure, deterministic, non-degenerate hit rate (~1/everyNDays).
//  (b) applyGoalErrandOverride: replaces ONLY the wander:true segment; all others byte-identical;
//      null/undefined personalGoal → template unchanged.
//  (c) activityLabelFor("goal") === "为心事奔忙".
//  (d) regression: buildDailyTemplate output feeding through the planner call chain is
//      unaffected when personalGoal is absent (AC-016.3).

import { describe, it, expect } from "vitest";
import {
  shouldPursueGoalToday,
  applyGoalErrandOverride,
  GOAL_ERRAND_EVERY_N_DAYS,
  type PersonalGoal,
} from "../server/src/agent-brain/planning/goal-errand.js";
import { buildDailyTemplate } from "../server/src/agent-brain/planning/templates.js";
import { activityLabelFor } from "../server/src/agent-brain/planning/activity-labels.js";
import type { DailyTemplate } from "../server/src/agent-brain/planning/types.js";

describe("WX-PLAN-REQ-016 — shouldPursueGoalToday (pure, deterministic)", () => {
  it("AC-016.1 — same inputs twice → same output", () => {
    for (let day = 0; day < 10; day++) {
      const a = shouldPursueGoalToday("npc_1", day, "world-seed-x");
      const b = shouldPursueGoalToday("npc_1", day, "world-seed-x");
      expect(b).toBe(a);
    }
  });

  it("AC-016.1 — hit rate over 40 days is roughly 1/everyNDays (non-degenerate)", () => {
    const N = 40;
    let hits = 0;
    for (let day = 0; day < N; day++) {
      if (shouldPursueGoalToday("npc_fixed", day, "seed_fixed", 4)) hits++;
    }
    // Expected ~10 (N/4); allow a generous band so this isn't flaky, but reject degenerate
    // always-true (40) / always-false (0).
    expect(hits).toBeGreaterThanOrEqual(5);
    expect(hits).toBeLessThanOrEqual(15);
  });

  it("different characterId/worldSeed can shift which days hit (not globally synced)", () => {
    const daysA = new Set<number>();
    const daysB = new Set<number>();
    for (let day = 0; day < 40; day++) {
      if (shouldPursueGoalToday("npc_a", day, "seed_1")) daysA.add(day);
      if (shouldPursueGoalToday("npc_b", day, "seed_1")) daysB.add(day);
    }
    expect(daysA).not.toEqual(daysB);
  });

  it("everyNDays<=0 → always false (no divide-by-zero, no crash)", () => {
    for (let day = 0; day < 10; day++) {
      expect(shouldPursueGoalToday("npc_1", day, "seed", 0)).toBe(false);
      expect(shouldPursueGoalToday("npc_1", day, "seed", -1)).toBe(false);
    }
  });

  it("default cadence constant is 4", () => {
    expect(GOAL_ERRAND_EVERY_N_DAYS).toBe(4);
  });
});

describe("WX-PLAN-REQ-016 — applyGoalErrandOverride (pure, segment-level)", () => {
  const goal: PersonalGoal = { text: "找回祖传的酒壶", type: "fetch", itemName: "酒壶" };

  it("AC-016.3 — null/undefined personalGoal → template unchanged", () => {
    const template = buildDailyTemplate("夜市摊主", 42);
    const outNull = applyGoalErrandOverride(template, null);
    const outUndef = applyGoalErrandOverride(template, undefined);
    expect(outNull).toEqual(template);
    expect(outUndef).toEqual(template);
  });

  it("AC-016.2 — replaces ONLY the wander:true segment; other segments byte-identical", () => {
    const template = buildDailyTemplate("夜市摊主", 42);
    const wanderIdx = template.items.findIndex((it) => it.wander);
    expect(wanderIdx).toBeGreaterThanOrEqual(0);

    const out = applyGoalErrandOverride(template, goal);
    expect(out.roleBucket).toBe(template.roleBucket);
    expect(out.items).toHaveLength(template.items.length);

    for (let i = 0; i < template.items.length; i++) {
      if (i === wanderIdx) continue;
      expect(out.items[i]).toEqual(template.items[i]);
    }

    const replaced = out.items[wanderIdx];
    expect(replaced.activityTag).toBe("goal");
    expect(replaced.plan).toContain(goal.text);
    expect(replaced.placeKind).toBe("market"); // fetch -> market
    expect(replaced.wander).toBe(true);
    expect(replaced.period).toBe(template.items[wanderIdx].period);
  });

  it("placeKind mapping: fetch/deliver -> market, talk -> public", () => {
    const template = buildDailyTemplate("船坞工头", 7);
    const wanderIdx = template.items.findIndex((it) => it.wander);

    const fetchGoal: PersonalGoal = { text: "取回工具箱", type: "fetch" };
    const deliverGoal: PersonalGoal = { text: "把信送到", type: "deliver", targetId: "npc_2" };
    const talkGoal: PersonalGoal = { text: "找人问个清楚", type: "talk", targetId: "npc_3" };

    expect(applyGoalErrandOverride(template, fetchGoal).items[wanderIdx].placeKind).toBe("market");
    expect(applyGoalErrandOverride(template, deliverGoal).items[wanderIdx].placeKind).toBe("market");
    expect(applyGoalErrandOverride(template, talkGoal).items[wanderIdx].placeKind).toBe("public");
  });

  it("never mutates the input template", () => {
    const template = buildDailyTemplate("改装技师", 3);
    const before: DailyTemplate = JSON.parse(JSON.stringify(template));
    applyGoalErrandOverride(template, goal);
    expect(template).toEqual(before);
  });

  it("if no segment is wander:true, template items pass through unmodified (defensive)", () => {
    const noWanderTemplate: DailyTemplate = {
      roleBucket: "generic",
      items: [
        { period: "morning", plan: "a", motivation: "m", placeKind: "home", activityTag: "rest", wander: false },
        { period: "midday", plan: "b", motivation: "m", placeKind: "home", activityTag: "rest", wander: false },
        { period: "afternoon", plan: "c", motivation: "m", placeKind: "home", activityTag: "rest", wander: false },
        { period: "evening", plan: "d", motivation: "m", placeKind: "home", activityTag: "rest", wander: false },
        { period: "night", plan: "e", motivation: "m", placeKind: "home", activityTag: "rest", wander: false },
      ],
    };
    const out = applyGoalErrandOverride(noWanderTemplate, goal);
    expect(out.items).toEqual(noWanderTemplate.items);
  });
});

describe("WX-ACT-REQ-001 — activityLabelFor(\"goal\")", () => {
  it("returns 为心事奔忙", () => {
    expect(activityLabelFor("goal")).toBe("为心事奔忙");
  });
});
