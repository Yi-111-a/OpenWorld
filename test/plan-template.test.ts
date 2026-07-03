// test/plan-template.test.ts
// WX-PLAN-REQ-001 / -007 / -008 — occupation templates, survival rewrite, reflection threshold.
//
// These are PURE functions (no server boot, no DB). We import them directly (dynamic .js
// path, matching the brain-decision test convention) and assert BEHAVIOUR, not "called".

import { describe, it, expect } from "vitest";
import {
  bucketForRole,
  buildDailyTemplate,
  buildPlan,
  applySurvival,
  PERIODS,
  type PlaceKind,
  type PlaceResolver,
  type ResolvedPlace,
} from "../server/src/agent-brain/planning/index.js";
import { planSeed } from "../server/src/agent-brain/planning/seed.js";
import {
  REFLECTION_IMPORTANCE_THRESHOLD,
} from "../server/src/agent-brain/memory/scoring.js";
import { shouldReflect } from "../server/src/agent-brain/memory/reflect.js";
import {
  LOW_GOLD_THRESHOLD,
  LOW_STAMINA_THRESHOLD,
} from "../server/src/agent-brain/planning/survival-constants.js";

// A deterministic resolver that maps each kind to a distinct fake location + coord, so we can
// assert placement without a world. Coord derives from the kind so it is stable.
function fakeResolver(): PlaceResolver {
  const kinds: PlaceKind[] = ["home", "work", "market", "public", "eatery"];
  return {
    resolve(kind: PlaceKind): ResolvedPlace | null {
      const idx = kinds.indexOf(kind);
      return { location: `loc_${kind}`, pointId: `pt_${kind}`, x: 10 + idx * 10, y: 20 + idx * 5 };
    },
  };
}

describe("WX-PLAN-REQ-001 — occupation templates", () => {
  it("role keywords bucket correctly; unknown role → generic (never throws, 5 segments)", () => {
    expect(bucketForRole("酒吧老板")).toBe("bartender");
    expect(bucketForRole("夜市摊主")).toBe("vendor");
    expect(bucketForRole("船坞工头")).toBe("foreman");
    expect(bucketForRole("改装技师")).toBe("mechanic");
    expect(bucketForRole("驳船船工")).toBe("boatman");
    expect(bucketForRole("码头调度")).toBe("boatman");
    expect(bucketForRole("茶客")).toBe("generic");
    expect(bucketForRole("")).toBe("generic");
    expect(bucketForRole(undefined)).toBe("generic");

    const t = buildDailyTemplate("茶客", 123);
    expect(t.items.map((i) => i.period)).toEqual([...PERIODS]);
  });

  it("AC-001.1/.2 — same (role, seed) → byte-identical 5-segment template in fixed order", () => {
    const a = buildDailyTemplate("酒吧老板", 42);
    const b = buildDailyTemplate("酒吧老板", 42);
    expect(b).toEqual(a);
    expect(a.items.map((i) => i.period)).toEqual(["morning", "midday", "afternoon", "evening", "night"]);
  });

  it("AC-001.3 — bartender works evening/night at a shop; vendor sells at night market in evening", () => {
    const bar = buildDailyTemplate("酒吧老板", 1);
    const eve = bar.items.find((i) => i.period === "evening")!;
    const night = bar.items.find((i) => i.period === "night")!;
    expect(eve.placeKind).toBe("work");
    expect(eve.activityTag).toBe("open_shop");
    expect(night.activityTag).toBe("open_shop");

    const vendor = buildDailyTemplate("夜市摊主", 1);
    const vEve = vendor.items.find((i) => i.period === "evening")!;
    expect(vEve.placeKind).toBe("work");
    expect(vEve.activityTag).toBe("open_shop");
  });

  it("AC-001.4 — at least one wander block; buildPlan resolves it reproducibly", () => {
    const seed = planSeed("world", "npc_1", 3);
    const r1 = buildPlan({ characterId: "npc_1", role: "酒吧老板", gameDay: 3, seed, resolver: fakeResolver() });
    const r2 = buildPlan({ characterId: "npc_1", role: "酒吧老板", gameDay: 3, seed, resolver: fakeResolver() });
    expect(r2.plan).toEqual(r1.plan);
    expect(r2.segments).toEqual(r1.segments);
    expect(r1.segments.some((s) => s.wander)).toBe(true);
    // persisted plan carries a real location per segment
    for (const item of r1.plan.items) {
      expect(typeof item.location).toBe("string");
    }
  });
});

describe("WX-PLAN-REQ-007 — survival pressure (zero LLM)", () => {
  const seed = planSeed("world", "npc_x", 1);

  function seg(role: string, survival: { gold: number; stamina: number } | null) {
    return buildPlan({ characterId: "npc_x", role, gameDay: 1, seed, resolver: fakeResolver(), survival }).segments;
  }

  it("AC-007.1 — low gold inserts a work block in the afternoon; healthy gold does not", () => {
    const poor = applySurvival(seg("酒吧老板", null), { gold: LOW_GOLD_THRESHOLD - 1, stamina: 100 }, fakeResolver(), seed);
    const rich = applySurvival(seg("酒吧老板", null), { gold: LOW_GOLD_THRESHOLD + 50, stamina: 100 }, fakeResolver(), seed);
    const poorAft = poor.find((s) => s.period === "afternoon")!;
    const richAft = rich.find((s) => s.period === "afternoon")!;
    expect(poorAft.activityTag).toBe("work");
    // healthy gold leaves the afternoon mingling as-is (not forced to work)
    expect(richAft.activityTag).not.toBe("work");
  });

  it("AC-007.2 — low stamina rewrites evening to rest at home", () => {
    const tired = applySurvival(seg("酒吧老板", null), { gold: 1000, stamina: LOW_STAMINA_THRESHOLD - 1 }, fakeResolver(), seed);
    const eve = tired.find((s) => s.period === "evening")!;
    expect(eve.activityTag).toBe("rest");
    expect(eve.placeKind).toBe("home");
  });

  it("AC-007.3 — thresholds gate the branch (different stamina → different evening)", () => {
    const justAbove = applySurvival(seg("酒吧老板", null), { gold: 1000, stamina: LOW_STAMINA_THRESHOLD }, fakeResolver(), seed);
    const eve = justAbove.find((s) => s.period === "evening")!;
    expect(eve.activityTag).not.toBe("rest"); // == threshold is NOT below → no rest rewrite
  });
});

describe("WX-PLAN-REQ-008 — reflection threshold lowered to 150", () => {
  it("AC-008.1 — threshold constant is 150", () => {
    expect(REFLECTION_IMPORTANCE_THRESHOLD).toBe(150);
  });

  it("AC-008.2 — accumulated importance in (150,500) now triggers shouldReflect (was false at 500)", () => {
    // 40 statements * importance 5 = 200, which is >150 but <=500.
    const statements = Array.from({ length: 40 }, () => ({ description: "m", importance: 5 }));
    const sum = statements.reduce((a, s) => a + s.importance, 0);
    expect(sum).toBeGreaterThan(150);
    expect(sum).toBeLessThanOrEqual(500);
    expect(shouldReflect(statements)).toBe(true);
  });

  it("below 150 still does not reflect", () => {
    const statements = Array.from({ length: 20 }, () => ({ description: "m", importance: 5 })); // 100
    expect(shouldReflect(statements)).toBe(false);
  });
});
