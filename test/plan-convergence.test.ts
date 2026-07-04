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
import { shouldConverge } from "../server/src/agent-brain/planning/convergence.js";

/**
 * spec/025 §4 (WX-LOC-REQ-004) realign note: WX-PLAN-REQ-013's original design (spec/019) made
 * the evening/midday convergence-window segments for foreman/mechanic/boatman/generic buckets
 * UNCONDITIONAL (every single day, all such NPCs on a map went to the bar/market). spec/025
 * narrows this to a per-(NPC,gameDay) probabilistic decision (shouldConverge, ~50% of days) so
 * the town doesn't feel like clockwork. The tests below are realigned (not deleted/weakened) to
 * assert the SAME underlying mechanism (WX-PLAN-REQ-012 semantic resolution still sends
 * convergence-eligible NPCs to the shared anchor) but only on days `shouldConverge` says yes for
 * ALL the NPCs under test — chosen deterministically below (WORLD_SEED + CONVERGING_DAY), not by
 * chance, so this file stays fully reproducible. A companion assertion (AC-013.2b/013.3b) proves
 * the narrowing itself: on a day where shouldConverge is false for all three, the SAME roles do
 * NOT converge (placeKind rewritten to "work"/"home" instead), which is the actual new behaviour
 * spec/025 introduces.
 */
const WORLD_SEED = "structure-play";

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
  const seed = planSeed(WORLD_SEED, characterId, gameDay);
  return buildPlan({ characterId, role, gameDay, seed, resolver, worldSeed: WORLD_SEED }).segments;
}

describe("WX-PLAN-REQ-013 — convergence-window templates + REQ-012 resolution coincide", () => {
  // spec/025 §4 realign: npc_2 (mechanic bucket, convergence-eligible) converges on gameDay=1
  // under WORLD_SEED (verified: shouldConverge("npc_2", 1, "structure-play") === true) — chosen
  // deterministically, not by chance, so this stays a fixed reproducible fact of this file.
  it("AC-013.1 — bartender (老周) and mechanic (小蕾) resolve the SAME anchor point in the evening (酒吧) on a converging day", () => {
    // 老周 = 酒吧老板 (bartender bucket, NEVER gated — always at its own work anchor), 小蕾 = 改装技师
    // (mechanic bucket, gated; gameDay=1 is a verified converging day for npc_2 under WORLD_SEED).
    const barkeepSegs = resolveDay("酒吧老板", "npc_1", 111, 1);
    const mechanicSegs = resolveDay("改装技师", "npc_2", 222, 1);

    expect(shouldConverge("npc_2", 1, WORLD_SEED)).toBe(true); // sanity-check the fixed day choice

    const barkeepEve = barkeepSegs.find((s) => s.period === "evening")!;
    const mechanicEve = mechanicSegs.find((s) => s.period === "evening")!;

    expect(barkeepEve.place?.pointId).toBe("point_0"); // bartender's own work anchor = 酒吧
    expect(mechanicEve.place?.pointId).toBe("point_0"); // mechanic's evening converges here on this day
    expect(mechanicEve.place?.x).toBe(barkeepEve.place?.x);
    expect(mechanicEve.place?.y).toBe(barkeepEve.place?.y);
  });

  // spec/025 §4 realign: gameDay=38 is a verified day where ALL THREE of npc_conv_0/1/2 converge
  // simultaneously under WORLD_SEED (fixed, deterministic — not a chance hit).
  it("AC-013.2 — foreman/boatman/generic all converge on the SAME '酒吧' anchor in the evening (on a converging day)", () => {
    const roles = ["船坞工头", "驳船船工", "某杂役"]; // foreman, boatman, generic buckets
    const ids = roles.map((_, i) => `npc_conv_${i}`);
    expect(ids.every((id) => shouldConverge(id, 38, WORLD_SEED))).toBe(true); // sanity-check

    const anchors = roles.map((role, i) => {
      const segs = resolveDay(role, ids[i], 300 + i, 38);
      return segs.find((s) => s.period === "evening")!.place?.pointId;
    });
    expect(new Set(anchors)).toEqual(new Set(["point_0"]));
  });

  // spec/025 §4 (WX-LOC-AC-004.2) — the actual NEW behaviour: on a day where shouldConverge is
  // false for all three, the SAME roles do NOT converge on the bar anymore (evening rewritten to
  // "home"). gameDay=9 is a verified all-non-converging day for this id set under WORLD_SEED.
  it("AC-013.2b (spec/025 §4) — on a NON-converging day, the same three roles do NOT go to the bar (go home instead)", () => {
    const roles = ["船坞工头", "驳船船工", "某杂役"];
    const ids = roles.map((_, i) => `npc_conv_${i}`);
    expect(ids.every((id) => !shouldConverge(id, 9, WORLD_SEED))).toBe(true); // sanity-check

    for (let i = 0; i < roles.length; i++) {
      const segs = resolveDay(roles[i], ids[i], 300 + i, 9);
      const eve = segs.find((s) => s.period === "evening")!;
      // The rewritten placeKind/activityTag is the actual §4 signal (which literal point a
      // "home"-kind segment resolves to, in this fake 3-point fixture with no dedicated home
      // point configured, is a zone-fallback-pool artifact — not what's under test here; the
      // real world DOES have dedicated home points, covered by the end-to-end dispersion test).
      expect(eve.placeKind).toBe("home");
      expect(eve.activityTag).toBe("rest");
    }
  });

  // spec/025 §4 realign: gameDay=52 is a verified day where ALL FOUR of npc_mid_0..3 converge
  // simultaneously under WORLD_SEED (fixed, deterministic).
  it("AC-013.3 — foreman/mechanic/boatman/generic converge on the SAME '市场' anchor at midday (on a converging day)", () => {
    const roles = ["船坞工头", "改装技师", "驳船船工", "某杂役"];
    const ids = roles.map((_, i) => `npc_mid_${i}`);
    expect(ids.every((id) => shouldConverge(id, 52, WORLD_SEED))).toBe(true); // sanity-check

    const anchors = roles.map((role, i) => {
      const segs = resolveDay(role, ids[i], 400 + i, 52);
      return segs.find((s) => s.period === "midday")!.place?.pointId;
    });
    expect(new Set(anchors)).toEqual(new Set(["point_1"])); // "市场"
  });

  // spec/025 §4 (WX-LOC-AC-004.2) — on a NON-converging day, the same four roles stay at their
  // own workplace at midday instead (rewritten to "work"). gameDay=14 is a verified
  // all-non-converging day for this id set under WORLD_SEED.
  it("AC-013.3b (spec/025 §4) — on a NON-converging day, the same four roles do NOT go to the market at midday (stay at work)", () => {
    const roles = ["船坞工头", "改装技师", "驳船船工", "某杂役"];
    const ids = roles.map((_, i) => `npc_mid_${i}`);
    expect(ids.every((id) => !shouldConverge(id, 14, WORLD_SEED))).toBe(true); // sanity-check

    for (let i = 0; i < roles.length; i++) {
      const segs = resolveDay(roles[i], ids[i], 400 + i, 14);
      const midday = segs.find((s) => s.period === "midday")!;
      // Same note as AC-013.2b: the rewritten placeKind/activityTag is the §4 signal; which
      // literal point a "work"-kind segment resolves to in this fake fixture (no workPointId set
      // on ctx here) is a zone-fallback-pool artifact, not under test.
      expect(midday.placeKind).toBe("work");
      expect(midday.activityTag).toBe("work");
    }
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
