// test/plan-daily.test.ts
// WX-PLAN-REQ-002 / -003 / -004 — daily-plan generation (offline + online personalisation +
// LLM-invention fallback), plan-follow movement, and future-only replan / unreachable repair.
//
// Pure-function level (no server boot). Uses a fake PlaceResolver + a mock DailyPlanClient so
// call counts are asserted directly (WX-PLAN-AC-002.3).

import { describe, it, expect } from "vitest";
import { vi } from "vitest";
import {
  buildPlan,
  generateDailyPlan,
  decidePlanMove,
  replanFuture,
  repairUnreachable,
  type DailyPlanClient,
  type PlaceKind,
  type PlaceResolver,
  type ResolvedPlace,
  type ResolvedSegment,
} from "../server/src/agent-brain/planning/index.js";
import { planSeed } from "../server/src/agent-brain/planning/seed.js";

function fakeResolver(): PlaceResolver {
  const kinds: PlaceKind[] = ["home", "work", "market", "public", "eatery"];
  return {
    resolve(kind: PlaceKind): ResolvedPlace | null {
      const idx = kinds.indexOf(kind);
      return { location: `loc_${kind}`, pointId: `pt_${kind}`, x: 30 + idx * 20, y: 40 + idx * 10 };
    },
  };
}

describe("WX-PLAN-REQ-002 — daily plan generation + personalisation", () => {
  it("AC-002.2 — offline (no client): template plan, deterministic, no async LLM", async () => {
    const seed = planSeed("world", "npc_1", 2);
    const a = await generateDailyPlan({ characterId: "npc_1", role: "夜市摊主", gameDay: 2, seed, resolver: fakeResolver() });
    const b = await generateDailyPlan({ characterId: "npc_1", role: "夜市摊主", gameDay: 2, seed, resolver: fakeResolver() });
    expect(b.plan).toEqual(a.plan);
    expect(a.plan.items).toHaveLength(5);
  });

  it("AC-002.3 — online: EXACTLY ONE daily_plan call per NPC per day (mock count)", async () => {
    const seed = planSeed("world", "npc_1", 2);
    // A well-behaved client that only rewords the plan text (keeps allowed locations).
    const personalize = vi.fn(async (params: Parameters<DailyPlanClient["personalize"]>[0]) => {
      return params.template.items.map((it) => ({
        period: it.period,
        plan: `个性化：${it.plan}`,
        motivation: it.motivation,
        location: it.location, // uses an allowed location
      }));
    });
    const client: DailyPlanClient = { personalize };

    const out = await generateDailyPlan({ characterId: "npc_1", role: "夜市摊主", gameDay: 2, seed, resolver: fakeResolver(), client });
    expect(personalize).toHaveBeenCalledTimes(1);
    // personalised text applied
    expect(out.plan.items.every((i) => i.plan.startsWith("个性化："))).toBe(true);

    // 6 NPCs × 1 day → 6 calls (fresh independent counter).
    const p2 = vi.fn(async (params: Parameters<DailyPlanClient["personalize"]>[0]) =>
      params.template.items.map((it) => ({ period: it.period, plan: it.plan, location: it.location })),
    );
    const client2: DailyPlanClient = { personalize: p2 };
    for (const id of ["npc_1", "npc_2", "npc_3", "npc_4", "npc_5", "npc_6"]) {
      await generateDailyPlan({ characterId: id, role: "夜市摊主", gameDay: 5, seed: planSeed("w", id, 5), resolver: fakeResolver(), client: client2 });
    }
    expect(p2).toHaveBeenCalledTimes(6);
  });

  it("AC-002.4 — LLM invents a location or returns garbage → fall back to template (no throw)", async () => {
    const seed = planSeed("world", "npc_1", 2);
    const template = buildPlan({ characterId: "npc_1", role: "夜市摊主", gameDay: 2, seed, resolver: fakeResolver() }).plan;

    // Client invents a location not in the allowed set.
    const inventing: DailyPlanClient = {
      personalize: async () =>
        template.items.map((it) => ({ period: it.period, plan: it.plan, location: "SECRET_BASEMENT" })),
    };
    const out1 = await generateDailyPlan({ characterId: "npc_1", role: "夜市摊主", gameDay: 2, seed, resolver: fakeResolver(), client: inventing });
    expect(out1.plan).toEqual(template); // fell back to template

    // Client returns structurally garbage.
    const garbage: DailyPlanClient = { personalize: async () => ({ nope: true }) };
    const out2 = await generateDailyPlan({ characterId: "npc_1", role: "夜市摊主", gameDay: 2, seed, resolver: fakeResolver(), client: garbage });
    expect(out2.plan).toEqual(template);

    // Client throws → still fine.
    const thrower: DailyPlanClient = { personalize: async () => { throw new Error("boom"); } };
    const out3 = await generateDailyPlan({ characterId: "npc_1", role: "夜市摊主", gameDay: 2, seed, resolver: fakeResolver(), client: thrower });
    expect(out3.plan).toEqual(template);
  });
});

describe("WX-PLAN-REQ-003 — plan-follow movement", () => {
  const bounds = { width: 400, height: 300 };

  it("AC-003.1 — non-wander segment → move_to the resolved place; deterministic", () => {
    const fixed: ResolvedSegment = {
      period: "evening", plan: "开门", motivation: "m", activityTag: "open_shop",
      placeKind: "work", wander: false,
      place: { location: "loc_work", pointId: "pt_work", x: 120, y: 90 },
    };
    const a = decidePlanMove(fixed, bounds, 111);
    const b = decidePlanMove(fixed, bounds, 111);
    expect(a).toEqual(b);
    expect(a.fallback).toBe(false);
    expect(a.intent).toEqual({ kind: "move_to", target: { x: 120, y: 90 } });
  });

  it("AC-003.3 — wander block roams within radius, seeded + reproducible, in-bounds", () => {
    const wanderSeg: ResolvedSegment = {
      period: "afternoon", plan: "闲逛", motivation: "m", activityTag: "socialize",
      placeKind: "public", wander: true,
      place: { location: "loc_public", pointId: "pt_public", x: 200, y: 150 },
    };
    const a = decidePlanMove(wanderSeg, bounds, 7);
    const b = decidePlanMove(wanderSeg, bounds, 7);
    expect(a).toEqual(b);
    const c = decidePlanMove(wanderSeg, bounds, 8);
    // different seed can produce a different destination
    expect(c.intent).not.toEqual(a.intent);
    // within radius (48px) of the place, clamped in-bounds
    if (a.intent && "target" in a.intent && "x" in a.intent.target) {
      expect(Math.abs(a.intent.target.x - 200)).toBeLessThanOrEqual(48);
      expect(Math.abs(a.intent.target.y - 150)).toBeLessThanOrEqual(48);
      expect(Number.isInteger(a.intent.target.x)).toBe(true);
    }
  });

  it("AC-003.4 — segment without a coordinate → fallback:true (caller wanders)", () => {
    const noCoord: ResolvedSegment = {
      period: "morning", plan: "x", motivation: "m", activityTag: "work",
      placeKind: "work", wander: false,
      place: { location: "loc_work", pointId: null, x: null, y: null },
    };
    const r = decidePlanMove(noCoord, bounds, 1);
    expect(r.fallback).toBe(true);
    expect(r.intent).toBeNull();
    // null segment too
    expect(decidePlanMove(null, bounds, 1).fallback).toBe(true);
  });
});

describe("WX-PLAN-REQ-016 — goal-errand override regression (backward-compat)", () => {
  it("AC-016.3 — no personalGoal param → plan byte-identical to pre-REQ-016 behaviour", async () => {
    const seed = planSeed("world", "npc_1", 2);
    const withoutParam = await generateDailyPlan({ characterId: "npc_1", role: "夜市摊主", gameDay: 2, seed, resolver: fakeResolver() });
    const withNullGoal = await generateDailyPlan({ characterId: "npc_1", role: "夜市摊主", gameDay: 2, seed, resolver: fakeResolver(), personalGoal: null });
    expect(withNullGoal.plan).toEqual(withoutParam.plan);
    expect(withNullGoal.result.segments).toEqual(withoutParam.result.segments);
  });

  it("AC-016.2 — with personalGoal, on a day shouldPursueGoalToday hits, the wander segment becomes a goal errand", () => {
    const personalGoal = { text: "寻回旧友的信物", type: "fetch" as const };
    // Scan a bounded range of game days for one where the errand actually triggers (avoids
    // coupling this test to the internal hash implementation while staying deterministic).
    let hitDay: number | null = null;
    for (let day = 0; day < 60; day++) {
      const seed = planSeed("world_g", "npc_goal", day);
      const withGoal = buildPlan({
        characterId: "npc_goal",
        role: "夜市摊主",
        gameDay: day,
        seed,
        resolver: fakeResolver(),
        worldSeed: "world_g",
        personalGoal,
      });
      if (withGoal.segments.some((s) => s.activityTag === "goal")) {
        hitDay = day;
        break;
      }
    }
    expect(hitDay).not.toBeNull();

    const seed = planSeed("world_g", "npc_goal", hitDay!);
    const withGoal = buildPlan({
      characterId: "npc_goal", role: "夜市摊主", gameDay: hitDay!, seed, resolver: fakeResolver(),
      worldSeed: "world_g", personalGoal,
    });
    const withoutGoal = buildPlan({
      characterId: "npc_goal", role: "夜市摊主", gameDay: hitDay!, seed, resolver: fakeResolver(),
      worldSeed: "world_g",
    });

    const goalSeg = withGoal.segments.find((s) => s.activityTag === "goal");
    expect(goalSeg).toBeDefined();
    expect(goalSeg!.plan).toContain(personalGoal.text);
    expect(goalSeg!.wander).toBe(true);

    // Every other segment (by period) is unaffected.
    for (const s of withGoal.segments) {
      if (s.activityTag === "goal") continue;
      const baseline = withoutGoal.segments.find((b) => b.period === s.period);
      expect(s).toEqual(baseline);
    }
  });
});

describe("WX-PLAN-REQ-004 — future-only replan + unreachable repair", () => {
  const seed = planSeed("world", "npc_1", 4);
  const base = () => buildPlan({ characterId: "npc_1", role: "船坞工头", gameDay: 4, seed, resolver: fakeResolver() });

  it("AC-004.1 — replanFuture leaves past+current segments unchanged, only later may change", () => {
    const prior = base();
    const replanned = replanFuture(prior, "afternoon", fakeResolver(), seed + 999);
    // morning/midday/afternoon (index <= afternoon) unchanged
    for (const p of ["morning", "midday", "afternoon"] as const) {
      const a = prior.segments.find((s) => s.period === p)!;
      const b = replanned.segments.find((s) => s.period === p)!;
      expect(b).toEqual(a);
    }
    // reproducible
    const replanned2 = replanFuture(prior, "afternoon", fakeResolver(), seed + 999);
    expect(replanned2.segments).toEqual(replanned.segments);
  });

  it("AC-004.2 — repairUnreachable swaps only unreachable places, rule-only (no LLM)", () => {
    const prior = base();
    // pretend the 'work' place is unreachable; nearest reachable is a fixed fallback point.
    const isReachable = (place: ResolvedPlace) => place.location !== "loc_work";
    const nearest = (kind: PlaceKind): ResolvedPlace => ({ location: `near_${kind}`, pointId: `np_${kind}`, x: 5, y: 5 });
    const fixed = repairUnreachable(prior, isReachable, nearest, seed);
    for (const s of fixed.segments) {
      if (s.placeKind === "work" && prior.segments.find((x) => x.period === s.period)?.place?.location === "loc_work") {
        expect(s.place?.location).toBe("near_work");
      }
    }
    // reachable places are untouched
    const publicSeg = fixed.segments.find((s) => s.placeKind === "public");
    const priorPublic = prior.segments.find((s) => s.placeKind === "public");
    if (publicSeg && priorPublic) expect(publicSeg.place).toEqual(priorPublic.place);
  });
});
