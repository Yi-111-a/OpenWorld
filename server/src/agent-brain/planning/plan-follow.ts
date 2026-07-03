// server/src/agent-brain/planning/plan-follow.ts
//
// WX-PLAN-REQ-003/009 — plan-follow movement (replaces pure random wander when the brain is on).
//
// Given the current period's resolved segment, produce a `move_to` AgentIntent toward its
// place. A "wander block" segment roams within a seeded radius of the place; a non-wander
// segment heads to the fixed place point. When the segment can't be resolved to a coordinate
// (no per-map point graph, unresolved place, or the coordinate failed validation) the caller
// falls back to STAY-IN-AREA wander around the NPC's CURRENT position (stayInAreaMove) —
// NEVER to a global-bounds wander, which is what piled NPCs at the origin on multi-map worlds
// whose global worldSize is null (the 2026-07-03 smoke-test bug, WX-PLAN-REQ-009).
//
// Pure + seeded: no DB, no wall-clock, no Math.random. An optional injected `isWalkable`
// predicate lets the caller enforce the SAME per-map walkable-grid check the bridge applies,
// so we never even emit an intent toward a non-walkable pixel. The bridge still re-validates.
// Spec: spec/016.

import type { AgentIntent } from "../intent-schema.js";
import { mulberry32 } from "./seed.js";
import type { ResolvedSegment } from "./planner.js";

/** Wander radius (pixels) an NPC roams within its place during a wander block. */
export const WANDER_RADIUS_PX = 48;

/** Seeded attempts to find a walkable wander candidate before giving up. */
const WANDER_CANDIDATE_ATTEMPTS = 8;

export interface PlanMoveResult {
  /** The move_to intent to dispatch, or null when the caller should fall back. */
  intent: AgentIntent | null;
  /** True when we could not produce a valid coordinate target. */
  fallback: boolean;
}

/** Optional walkability predicate (per-map walkable grid), injected by the sim layer. */
export type WalkablePredicate = (x: number, y: number) => boolean;

function clampInt(v: number, lo: number, hi: number): number {
  const iv = Math.round(v);
  if (iv < lo) return lo;
  if (iv > hi) return hi;
  return iv;
}

function interior(bounds: { width: number; height: number }) {
  const w = Math.max(3, Math.floor(bounds.width));
  const h = Math.max(3, Math.floor(bounds.height));
  return { loX: 1, hiX: Math.max(1, w - 2), loY: 1, hiY: Math.max(1, h - 2) };
}

/**
 * Seeded roam candidate within `radius` of (cx,cy), clamped to the map interior and
 * (when a predicate is supplied) walkable. Tries a bounded number of seeded candidates;
 * returns null when none validates (caller then does not move — never a degenerate coord).
 */
function roamNear(
  cx: number,
  cy: number,
  bounds: { width: number; height: number },
  seed: number,
  isWalkable?: WalkablePredicate,
  radius = WANDER_RADIUS_PX,
): { x: number; y: number } | null {
  const { loX, hiX, loY, hiY } = interior(bounds);
  const rand = mulberry32(seed >>> 0);
  for (let i = 0; i < WANDER_CANDIDATE_ATTEMPTS; i++) {
    const dx = (rand() * 2 - 1) * radius;
    const dy = (rand() * 2 - 1) * radius;
    const x = clampInt(cx + dx, loX, hiX);
    const y = clampInt(cy + dy, loY, hiY);
    if (!isWalkable || isWalkable(x, y)) return { x, y };
  }
  return null;
}

/**
 * Decide the plan-follow move for `segment` given the NPC's map bounds.
 *
 *  - segment has a validated coordinate place:
 *      · wander block → seeded walkable point within WANDER_RADIUS_PX of the place,
 *      · fixed block  → the place coordinate itself (validated at resolve time).
 *  - segment has no coordinate → { intent:null, fallback:true } — the caller must use
 *    stayInAreaMove (current-position wander), NOT a global-bounds wander (WX-PLAN-REQ-009).
 *
 * @param seed        per-decision seed (tick + agent-derived) for reproducible wander.
 * @param isWalkable  optional per-map walkable-grid predicate (mirrors the bridge check).
 */
export function decidePlanMove(
  segment: ResolvedSegment | null,
  bounds: { width: number; height: number },
  seed: number,
  isWalkable?: WalkablePredicate,
): PlanMoveResult {
  if (!segment || !segment.place || segment.place.x === null || segment.place.y === null) {
    return { intent: null, fallback: true };
  }

  const { loX, hiX, loY, hiY } = interior(bounds);

  if (segment.wander) {
    const roam = roamNear(segment.place.x, segment.place.y, bounds, seed, isWalkable);
    if (roam) return { intent: { kind: "move_to", target: roam }, fallback: false };
    // No walkable roam candidate → head to the place point itself (validated at resolve time).
  }

  const x = clampInt(segment.place.x, loX, hiX);
  const y = clampInt(segment.place.y, loY, hiY);
  if (isWalkable && !isWalkable(x, y)) {
    // Resolved place is not actually walkable on this map → treat as unresolved.
    return { intent: null, fallback: true };
  }
  return { intent: { kind: "move_to", target: { x, y } }, fallback: false };
}

/**
 * WX-PLAN-REQ-009 — the STAY-IN-AREA fallback: a seeded walkable roam around the NPC's
 * CURRENT position. Used whenever the plan cannot provide a valid coordinate target.
 * Returns null when the current position is unknown or no walkable candidate exists —
 * in that case the NPC simply does not move this tick (never a degenerate coordinate).
 */
export function stayInAreaMove(
  current: { x: number; y: number } | null,
  bounds: { width: number; height: number },
  seed: number,
  isWalkable?: WalkablePredicate,
): AgentIntent | null {
  if (!current) return null;
  const roam = roamNear(current.x, current.y, bounds, seed, isWalkable);
  return roam ? { kind: "move_to", target: roam } : null;
}
