// test/plan-convergence.test.ts
// WX-PLAN-REQ-013 — convergence-window templates: most buckets share a placeKind with other
// buckets at the same period (evening → "public"/酒吧-matching, midday → "market"), so the
// WX-PLAN-REQ-012 semantic world-resolver sends same-map NPCs of DIFFERENT occupations to the
// SAME anchor at the SAME period. This is a pure-function test: build real per-role templates
// (buildDailyTemplate) + a real makePlaceResolver bound to a fake named-point world mirroring
// structure-play's cell_0_0 (酒吧/市场/街口), then assert same-period resolutions coincide.

import { describe, it, expect } from "vitest";
import { buildDailyTemplate } from "../server/src/agent-brain/planning/templates.js";
import { buildPlan } from "../server/src/agent-brain/planning/planner.js";
import {
  makePlaceResolver,
  type WorldFacade,
  type FacadePoint,
} from "../server/src/agent-brain/planning/world-resolver.js";
import { planSeed } from "../server/src/agent-brain/planning/seed.js";

/** Mirrors output/worlds/structure-play cell_0_0 after WX-PLAN-REQ-011 (spec/019). */
const CELL_0_0_POINTS: FacadePoint[] = [
  { id: "point_0", name: "酒吧", x: 512, y: 512 },
  { id: "point_1", name: "市场", x: 776, y: 264 },
  { id: "point_2", name: "街口", x: 264, y: 776 },
];

function namedWorld(points: FacadePoint[]): WorldFacade {
  return {
    hasMainAreaPointGraph: () => points.length > 0,
    getMainAreaPoints: () => points,
    getMainAreaPointZone: () => "中", // <5 points → world-manager degrades all to "中" (spec/016)
    getAvailableMainAreaZones: () => ["中"],
    mainLocationId: "main_area",
  };
}

/** Resolve a role's full day, same as planning-step.ts does (per-NPC resolver + buildPlan). */
function resolveDay(role: string, characterId: string, npcSeed: number, gameDay: number) {
  const resolver = makePlaceResolver(namedWorld(CELL_0_0_POINTS), { characterId, npcSeed });
  const seed = planSeed("structure-play", characterId, gameDay);
  return buildPlan({ characterId, role, gameDay, seed, resolver }).segments;
}

describe("WX-PLAN-REQ-013 — convergence-window templates + REQ-012 resolution coincide", () => {
  it("AC-013.1 — bartender (老周) and mechanic (小蕾) resolve the SAME anchor point in the evening (酒吧)", () => {
    // 老周 = 酒吧老板 (bartender bucket), 小蕾 = 改装技师 (mechanic bucket) — same map cell_0_0.
    const barkeepSegs = resolveDay("酒吧老板", "npc_1", 111, 1);
    const mechanicSegs = resolveDay("改装技师", "npc_2", 222, 1);

    const barkeepEve = barkeepSegs.find((s) => s.period === "evening")!;
    const mechanicEve = mechanicSegs.find((s) => s.period === "evening")!;

    expect(barkeepEve.place?.pointId).toBe("point_0"); // bartender's own work anchor = 酒吧
    expect(mechanicEve.place?.pointId).toBe("point_0"); // mechanic's evening now converges here too
    expect(mechanicEve.place?.x).toBe(barkeepEve.place?.x);
    expect(mechanicEve.place?.y).toBe(barkeepEve.place?.y);
  });

  it("AC-013.2 — foreman/boatman/generic all converge on the SAME '酒吧' anchor in the evening", () => {
    const roles = ["船坞工头", "驳船船工", "某杂役"]; // foreman, boatman, generic buckets
    const anchors = roles.map((role, i) => {
      const segs = resolveDay(role, `npc_conv_${i}`, 300 + i, 1);
      return segs.find((s) => s.period === "evening")!.place?.pointId;
    });
    expect(new Set(anchors)).toEqual(new Set(["point_0"]));
  });

  it("AC-013.3 — foreman/mechanic/boatman/generic converge on the SAME '市场' anchor at midday", () => {
    const roles = ["船坞工头", "改装技师", "驳船船工", "某杂役"];
    const anchors = roles.map((role, i) => {
      const segs = resolveDay(role, `npc_mid_${i}`, 400 + i, 1);
      return segs.find((s) => s.period === "midday")!.place?.pointId;
    });
    expect(new Set(anchors)).toEqual(new Set(["point_1"])); // "市场"
  });

  it("AC-013.4 — vendor keeps its OWN evening open_shop identity (not folded into the bar convergence)", () => {
    const vendor = buildDailyTemplate("夜市摊主", 1);
    const eve = vendor.items.find((i) => i.period === "evening")!;
    expect(eve.activityTag).toBe("open_shop");
    expect(eve.placeKind).toBe("work");
  });

  it("AC-013.5 — structural invariants preserved: 5 periods, fixed order, ≥1 wander block, reproducible", () => {
    for (const role of ["船坞工头", "改装技师", "驳船船工", "某杂役", "酒吧老板", "夜市摊主"]) {
      const a = buildDailyTemplate(role, 42);
      const b = buildDailyTemplate(role, 42);
      expect(b).toEqual(a);
      expect(a.items.map((i) => i.period)).toEqual([
        "morning",
        "midday",
        "afternoon",
        "evening",
        "night",
      ]);
      expect(a.items.some((i) => i.wander)).toBe(true);
    }
  });

  it("AC-013.6 — gate-off has zero interaction with these templates (pure functions, no env read)", () => {
    // buildDailyTemplate/buildPlan never read WX_AGENT_BRAIN or any env var — proven by direct
    // call outside of stepAiBrain (no gate check exists in these pure modules at all).
    delete process.env.WX_AGENT_BRAIN;
    const segs = resolveDay("船坞工头", "npc_gate", 1, 1);
    expect(segs).toHaveLength(5);
  });
});
