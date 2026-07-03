// server/src/agent-brain/planning/cross-map.ts
//
// WX-PLAN-REQ-015 (spec/023 §2) — cross-map evening convergence for isolated NPCs.
//
// docs/living-town-plan.md §3 (第二步 tail): NPCs alone on their own map (structure-play's 苏姐
// @cell_0_1, 铁锤@cell_1_1) never accumulate any conversation because start_conversation requires
// same-map co-location and they have no same-map peer. This module is a PURE decision helper:
// given the NPC's own map, whether it is the map's only resident, and the list of adjacent map
// ids (from the world's mapGraph), it deterministically picks ONE adjacent map to travel to
// during the evening convergence window — or null when the NPC should stay on its normal
// same-map plan-follow track (not isolated, or no adjacent map exists).
//
// Zero IO, zero wall-clock, zero unseeded randomness — same (currentMapId, isIsolated,
// adjacentMapIds, seed) always yields the same output. The caller (planning-step.ts) supplies
// isolation/adjacency from the live world; this module never queries the store itself.
//
// Spec: spec/023-living-town-director.md.

import { hashString } from "./seed.js";

/** The chosen cross-map travel target for an evening convergence attempt. */
export interface CrossMapTarget {
  mapId: string;
  viaPortal: true;
}

/**
 * Deterministically pick an adjacent map to travel to for evening convergence, or null when
 * the NPC should stay on its normal same-map behaviour.
 *
 *  - `!isIsolated` → null (the NPC already has same-map peers; no need to leave).
 *  - `adjacentMapIds` empty → null (nowhere to go).
 *  - Otherwise: a stable pick among `adjacentMapIds` (sorted for determinism regardless of the
 *    caller's iteration order) seeded by `seed`.
 */
export function pickCrossMapEveningTarget(
  currentMapId: string,
  isIsolated: boolean,
  adjacentMapIds: string[],
  seed: number,
): CrossMapTarget | null {
  if (!isIsolated) return null;
  const candidates = [...new Set(adjacentMapIds)].filter((id) => id !== currentMapId).sort();
  if (candidates.length === 0) return null;
  const idx = Math.abs(hashString(`${currentMapId}|cross-map-evening|${seed}`)) % candidates.length;
  return { mapId: candidates[idx], viaPortal: true };
}
