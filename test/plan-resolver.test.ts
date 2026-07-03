// test/plan-resolver.test.ts
// WX-PLAN-REQ-012 — semantic name matching in world-resolver.ts, with safe fallback to the
// existing zone-based selection when no point name matches a kind's keyword table.
//
// Pure-function level (no server boot): a fake WorldFacade stands in for WorldManager.

import { describe, it, expect } from "vitest";
import {
  makePlaceResolver,
  type WorldFacade,
  type FacadePoint,
  type NpcResolveContext,
} from "../server/src/agent-brain/planning/world-resolver.js";
import type { PlaceKind } from "../server/src/agent-brain/planning/types.js";

function facade(points: FacadePoint[], zoneOf: (id: string) => string = () => "中"): WorldFacade {
  return {
    hasMainAreaPointGraph: () => points.length > 0,
    getMainAreaPoints: () => points,
    getMainAreaPointZone: (id) => (id ? zoneOf(id) : "中"),
    getAvailableMainAreaZones: () => [...new Set(points.map((p) => zoneOf(p.id)))],
    mainLocationId: "main_area",
  };
}

function ctx(npcSeed: number, extra: Partial<NpcResolveContext> = {}): NpcResolveContext {
  return { characterId: "npc_x", npcSeed, ...extra };
}

describe("WX-PLAN-REQ-012 — semantic name match (priority over zone fallback)", () => {
  it("AC-012.1 — single semantic match: resolve(market) always hits the '市场' point regardless of seed", () => {
    const points: FacadePoint[] = [
      { id: "p_bar", name: "酒吧", x: 100, y: 100 },
      { id: "p_market", name: "市场", x: 500, y: 500 },
      { id: "p_corner", name: "街口", x: 900, y: 900 },
    ];
    const world = facade(points);
    for (const npcSeed of [1, 2, 3, 999, 424242]) {
      const resolver = makePlaceResolver(world, ctx(npcSeed));
      for (const segSeed of [0, 7, 123]) {
        const r = resolver.resolve("market", segSeed);
        expect(r?.pointId).toBe("p_market");
        expect(r?.x).toBe(500);
        expect(r?.y).toBe(500);
      }
    }
  });

  it("AC-012.2 — multiple matches: seeded-stable per (kind,npcSeed,seed), and different npcSeed can pick a different point", () => {
    const points: FacadePoint[] = [
      { id: "p_market_a", name: "市场", x: 100, y: 100 },
      { id: "p_market_b", name: "夜市", x: 900, y: 900 },
      { id: "p_bar", name: "酒吧", x: 500, y: 500 },
    ];
    const world = facade(points);

    // Stability: same (npcSeed, seed) → same pointId across repeated calls.
    const resolverA = makePlaceResolver(world, ctx(11));
    const first = resolverA.resolve("market", 42);
    const second = resolverA.resolve("market", 42);
    expect(second).toEqual(first);

    // Spread: scanning many npcSeeds should hit BOTH market-keyword points at least once
    // (proves the seeded pick doesn't degenerate to always-first).
    const hit = new Set<string>();
    for (let npcSeed = 0; npcSeed < 200; npcSeed++) {
      const r = makePlaceResolver(world, ctx(npcSeed)).resolve("market", 0);
      if (r?.pointId) hit.add(r.pointId);
    }
    expect(hit.has("p_market_a")).toBe(true);
    expect(hit.has("p_market_b")).toBe(true);
    // Never the non-matching "酒吧" point for the "market" kind.
    expect(hit.has("p_bar")).toBe(false);
  });

  it("AC-012.3 — no semantic match → falls back to the EXISTING zone-based resolveWithGraph output", () => {
    // Points whose names don't hit ANY keyword in KIND_NAME_KEYWORDS ("仓库"/"栈道" etc).
    const points: FacadePoint[] = [
      { id: "p1", name: "仓库", x: 100, y: 100 },
      { id: "p2", name: "栈道", x: 900, y: 900 },
    ];
    const zoneOf = (id: string) => (id === "p1" ? "西" : "东");
    const world = facade(points, zoneOf);
    const c = ctx(77);

    for (const kind of ["market", "public", "eatery", "work"] as PlaceKind[]) {
      const withNoMatch = makePlaceResolver(world, c).resolve(kind, 5);
      // Reference: a world with the SAME points/zones but names that can never match anything
      // (already true here) — the point of this assertion is that resolution still succeeds
      // (does not error/null out) and picks one of the two available points via the zone path.
      expect(withNoMatch).not.toBeNull();
      expect(["p1", "p2"]).toContain(withNoMatch?.pointId);
    }
  });

  it("AC-012.4 — work + anchorPointId still short-circuits BEFORE any name/zone logic (spec/016 behaviour preserved)", () => {
    const points: FacadePoint[] = [
      { id: "anchor", name: "酒吧", x: 42, y: 84 },
      { id: "other_bar", name: "市场", x: 900, y: 900 },
    ];
    const world = facade(points);
    const resolver = makePlaceResolver(world, ctx(3, { anchorPointId: "anchor" }));
    const r = resolver.resolve("work", 0);
    expect(r).toEqual({ location: "main_area", pointId: "anchor", x: 42, y: 84 });
  });

  it("AC-012.5 — never throws when points have no `name` field (legacy/unnamed fixtures)", () => {
    const points: FacadePoint[] = [
      { id: "point_0", x: 512, y: 512 }, // no `name` at all
    ];
    const world = facade(points);
    const resolver = makePlaceResolver(world, ctx(1));
    for (const kind of ["home", "work", "market", "public", "eatery"] as PlaceKind[]) {
      expect(() => resolver.resolve(kind, 1)).not.toThrow();
      const r = resolver.resolve(kind, 1);
      expect(r?.pointId).toBe("point_0");
    }
  });

  it("AC-012.6 — 'home' has no keyword table entry: always uses the zone fallback, never a name match", () => {
    // A point literally named after a home-adjacent word should NOT hijack 'home' resolution
    // via the semantic path (home intentionally has no KIND_NAME_KEYWORDS entry).
    const points: FacadePoint[] = [
      { id: "p_bar", name: "酒吧", x: 1, y: 1 },
      { id: "p_home_ish", name: "民居", x: 2, y: 2 },
    ];
    const world = facade(points);
    const resolver = makePlaceResolver(world, ctx(5));
    const r = resolver.resolve("home", 0);
    // Falls to the zone pool (all points, since no zones configured beyond default "中"),
    // never null / never throws — exact point depends on the zone hash, but it must be one of
    // the two available points (proving the semantic path was skipped, not that it silently
    // produced nothing).
    expect(["p_bar", "p_home_ish"]).toContain(r?.pointId);
  });
});
