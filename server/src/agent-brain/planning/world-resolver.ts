// server/src/agent-brain/planning/world-resolver.ts
//
// WX-PLAN-REQ-001/003/012 — build a PlaceResolver bound to the live world.
//
// Maps abstract PlaceKinds to concrete world targets WITHOUT hardcoding coordinates:
//   - If the world HAS a mainAreaPoint graph → each PlaceKind FIRST tries a semantic name match
//     against the graph's point names (WX-PLAN-REQ-012: "酒吧"/"市场"/... — this is what lets
//     multiple NPCs on the same map converge on the SAME named anchor during "convergence
//     window" template segments, spec/019). "work" with an anchorPointId still short-circuits
//     to that anchor first (unchanged from spec/016). When no name matches, we fall back to the
//     EXISTING zone-based selection (deterministic: hash(kind|npcSeed) picks among preferred
//     points in a zone chosen by the kind) — that fallback is byte-identical to the pre-REQ-012
//     behaviour for any world whose point names don't hit the keyword table (spec/016 fixtures,
//     worlds with unnamed / non-matching points).
//   - If the world has NO point graph (e.g. the baseline fixture) → resolve to a LOCATION id
//     (the NPC's anchor/preferredLocations for "home"/"work", else "main_area"); (x,y)=null so
//     plan-follow falls back to wander but the persisted plan still carries a real location.
//
// This is the ONLY planning file that reads the world; it depends on a minimal facade so it
// stays unit-testable. Non-throwing. Spec: spec/016, spec/019.

import type { PlaceKind, PlaceResolver, ResolvedPlace } from "./types.js";
import { hashString } from "./seed.js";

/** A main-area point as read from the world; `name` is optional for older/unnamed fixtures. */
export interface FacadePoint {
  id: string;
  x: number;
  y: number;
  /** Human-readable point name (Chinese, e.g. "酒吧"/"市场"). Absent on unnamed legacy points. */
  name?: string;
}

/** Minimal world facade the resolver needs (subset of WorldManager). */
export interface WorldFacade {
  hasMainAreaPointGraph(): boolean;
  /** All main-area points with coordinates (name optional — WX-PLAN-REQ-012). */
  getMainAreaPoints(): FacadePoint[];
  /** Zone of a point ("东"/"南"/"西"/"北"/"中" or similar); "中" default. */
  getMainAreaPointZone(pointId: string | null | undefined): string;
  /** Available zones (may be empty when no graph). */
  getAvailableMainAreaZones(): string[];
  /** Location id considered the public/main area (usually "main_area"). */
  mainLocationId: string;
}

/**
 * WX-PLAN-REQ-012 — PlaceKind → semantic keyword table. A point whose `name` contains ANY of a
 * kind's keywords (substring match) is a candidate for that kind. Checked BEFORE the zone
 * fallback so named worlds (spec/019 structure-play) converge NPCs on real anchors ("酒吧" for
 * evening socialising, "市场"/"夜市" for morning/midday trade) instead of degrading to
 * "everything is zone 中" (which is what happens with <5 points, see world-manager.ts
 * MIN_POINTS_FOR_ZONES). "home" intentionally has NO keyword table entry: homes are not named
 * public anchors in this world model, so "home" always uses the zone fallback (unchanged).
 *
 * "public"'s list deliberately does NOT include "街口" (street corner): the afternoon wander
 * block already targets "public" for ambient mingling, and REQ-013's evening convergence also
 * targets "public" wanting a SPECIFIC social destination (the bar), not a 50/50 split between
 * "go to the bar" and "go to the street corner" (which would defeat convergence — verified by
 * test/plan-convergence.test.ts). "街口" remains a legitimate point in its own right; it is
 * simply not in any kind's keyword pool, so it is only ever reached via the zone fallback.
 */
const KIND_NAME_KEYWORDS: Partial<Record<PlaceKind, string[]>> = {
  work: ["酒吧", "市场", "码头", "船坞"],
  market: ["市场", "夜市"],
  public: ["酒吧", "茶室", "桥头"],
  eatery: ["夜市", "茶室", "市场"],
};

/** Points whose `name` matches any keyword for `kind`. Empty when none match (→ caller falls back). */
function nameMatchCandidates(points: FacadePoint[], kind: PlaceKind): FacadePoint[] {
  const keywords = KIND_NAME_KEYWORDS[kind];
  if (!keywords || keywords.length === 0) return [];
  return points.filter((p) => {
    const name = p.name;
    if (typeof name !== "string" || name.length === 0) return false;
    return keywords.some((kw) => name.includes(kw));
  });
}

/** Per-NPC context the resolver personalises against. */
export interface NpcResolveContext {
  characterId: string;
  /** Stable per-NPC seed (world seed + id), so different NPCs resolve to different spots. */
  npcSeed: number;
  /** The NPC's home/rest location id (anchor / preferredLocations), if any. */
  homeLocation?: string | null;
  /** The NPC's workplace location id, if any. */
  workLocation?: string | null;
  /** The NPC's initial / current main-area point id, used as a work anchor when present. */
  anchorPointId?: string | null;
  /**
   * WX-LOC-REQ-003 — the NPC's own home mainAreaPoint id (from CharacterProfile.homePointId,
   * spec/025). When it names a real point in the graph, "home" short-circuits to it BEFORE any
   * zone-fallback logic — this is the fix for "home has no concept of where it is": previously
   * `home` had no keyword table entry at all and fell straight to the zone pool (spec/016 §…),
   * which is why every NPC's "night" segment landed on an arbitrary shared point instead of a
   * personal one. Absent/unmatched → falls through unchanged to the existing zone fallback
   * (backward compatible with worlds/profiles that don't set this field).
   */
  homePointId?: string | null;
  /**
   * WX-LOC-REQ-003 — the NPC's own workplace mainAreaPoint id (from CharacterProfile.workPointId,
   * spec/025). Takes priority over the existing `anchorPointId` short-circuit for "work" (an
   * explicit profile-level workplace assignment is more authoritative than a transient runtime
   * anchor). Absent/unmatched → falls through to `anchorPointId`, then to the existing name/zone
   * logic, unchanged.
   */
  workPointId?: string | null;
}

/**
 * PlaceKind → zone preference. With a real Chinese-zone world ("东/南/西/北/中") we spread kinds
 * across zones so different activities happen in different places (encourages movement + mingling).
 * Unknown zone sets degrade gracefully (we fall back to any available zone / any point).
 */
const KIND_ZONE_PREF: Record<PlaceKind, string[]> = {
  home: ["北", "西"],
  work: ["中", "东"],
  market: ["南", "中"],
  public: ["中"],
  eatery: ["南", "中"],
};

/** Deterministically pick a point among candidates by seed. */
function pickPoint(points: FacadePoint[], seed: number): FacadePoint | null {
  if (points.length === 0) return null;
  const idx = Math.abs(hashString(String(seed))) % points.length;
  return points[idx];
}

/**
 * Build a PlaceResolver for one NPC bound to `world`.
 * The `seed` argument to resolve() is a per-segment seed; it is combined with the NPC seed so
 * the SAME kind resolves consistently for an NPC across a day while different segments of a
 * wander block can still vary their destination.
 */
export function makePlaceResolver(world: WorldFacade, ctx: NpcResolveContext): PlaceResolver {
  const hasGraph = safe(() => world.hasMainAreaPointGraph(), false);
  const allPoints = hasGraph ? safe(() => world.getMainAreaPoints(), []) : [];
  const zones = hasGraph ? safe(() => world.getAvailableMainAreaZones(), []) : [];

  function resolveWithGraph(kind: PlaceKind, seed: number): ResolvedPlace | null {
    if (allPoints.length === 0) return null;

    // WX-LOC-REQ-003 — "work" prefers the NPC's own profile-level workPointId FIRST (more
    // authoritative than the transient anchorPointId below): an explicit occupation assignment
    // shouldn't be overridden by whatever point the NPC happens to be standing on right now.
    if (kind === "work" && ctx.workPointId) {
      const own = allPoints.find((p) => p.id === ctx.workPointId);
      if (own) {
        return { location: world.mainLocationId, pointId: own.id, x: own.x, y: own.y };
      }
    }

    // "work" falls back to the NPC's anchor point if it has one (their workplace is fixed).
    // Unchanged from spec/016 — this is the pre-existing behaviour for profiles without a
    // workPointId (backward compatible).
    if (kind === "work" && ctx.anchorPointId) {
      const anchor = allPoints.find((p) => p.id === ctx.anchorPointId);
      if (anchor) {
        return { location: world.mainLocationId, pointId: anchor.id, x: anchor.x, y: anchor.y };
      }
    }

    // WX-LOC-REQ-003 — "home" short-circuits to the NPC's own homePointId when present. Unlike
    // "work", "home" previously had NO personalisation hook at all (no keyword table entry,
    // straight to the zone pool) — this is the core fix for NPCs having no real home to go to at
    // night. Absent/unmatched homePointId falls through unchanged to the zone fallback below.
    if (kind === "home" && ctx.homePointId) {
      const own = allPoints.find((p) => p.id === ctx.homePointId);
      if (own) {
        return { location: world.mainLocationId, pointId: own.id, x: own.x, y: own.y };
      }
    }

    // WX-PLAN-REQ-012 — semantic name match FIRST: any point whose name hits this kind's
    // keyword table is preferred over the zone fallback, so named worlds (spec/019) converge
    // NPCs on the SAME anchor (e.g. "酒吧") during convergence-window template segments. Seeded
    // pick among the matched set (same hash recipe as the zone path) keeps it deterministic and
    // lets different NPCs spread across multiple same-kind-keyword points when several exist.
    const nameMatches = nameMatchCandidates(allPoints, kind);
    if (nameMatches.length > 0) {
      const pick = pickPoint(nameMatches, (hashString(`name|${kind}|${ctx.npcSeed}`) ^ seed) >>> 0);
      if (pick) {
        return { location: world.mainLocationId, pointId: pick.id, x: pick.x, y: pick.y };
      }
    }

    // No name match (or it produced nothing) → EXISTING zone-based fallback, unchanged.
    // Choose a preferred zone that actually exists; else any zone; else any point.
    const prefs = KIND_ZONE_PREF[kind] ?? [];
    const usableZones = prefs.filter((z) => zones.includes(z));
    const zone = usableZones.length > 0
      ? usableZones[Math.abs(hashString(`${kind}|${ctx.npcSeed}`)) % usableZones.length]
      : (zones.length > 0 ? zones[Math.abs(hashString(`${kind}|${ctx.npcSeed}|z`)) % zones.length] : null);

    const candidates = zone
      ? allPoints.filter((p) => safe(() => world.getMainAreaPointZone(p.id), "中") === zone)
      : allPoints;
    const pool = candidates.length > 0 ? candidates : allPoints;

    // Combine kind + npc + seed so a given (npc,kind) is stable but distinct across kinds.
    const pick = pickPoint(pool, (hashString(`${kind}|${ctx.npcSeed}`) ^ seed) >>> 0);
    if (!pick) return null;
    return { location: world.mainLocationId, pointId: pick.id, x: pick.x, y: pick.y };
  }

  function resolveLocationOnly(kind: PlaceKind): ResolvedPlace | null {
    // No point graph: resolve to a location id. home/work use NPC's own locations when known.
    let location: string;
    if (kind === "home") location = ctx.homeLocation ?? ctx.workLocation ?? world.mainLocationId;
    else if (kind === "work") location = ctx.workLocation ?? ctx.homeLocation ?? world.mainLocationId;
    else location = world.mainLocationId;
    return { location, pointId: null, x: null, y: null };
  }

  return {
    resolve(kind: PlaceKind, seed: number): ResolvedPlace | null {
      try {
        return hasGraph ? resolveWithGraph(kind, seed) : resolveLocationOnly(kind);
      } catch {
        return null;
      }
    },
  };
}

/** Run a world-facade getter, swallowing any error into a default (facade is untrusted). */
function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}
