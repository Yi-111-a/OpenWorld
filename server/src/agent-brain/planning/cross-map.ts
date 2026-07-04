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
 *
 * WX-LOC-REQ-007 (spec/025 §7) — optional `residentCounts`: when provided (map id → number of
 * characters currently on that map), candidates are FIRST narrowed to the adjacent map(s) with
 * the highest resident count (>0). Rationale: the whole point of evening convergence is social
 * contact — travelling to another EMPTY map just relocates the isolation (真机 observation:
 * two isolated NPCs coin-flip-swapping maps and staying alone). Ties (several equally-populated
 * maps) keep the existing seeded pick. Omitted / all-zero counts → existing behaviour unchanged
 * (backward compatible; the pre-REQ-007 pure tests pass as-is).
 */
export function pickCrossMapEveningTarget(
  currentMapId: string,
  isIsolated: boolean,
  adjacentMapIds: string[],
  seed: number,
  residentCounts?: ReadonlyMap<string, number>,
): CrossMapTarget | null {
  if (!isIsolated) return null;
  let candidates = [...new Set(adjacentMapIds)].filter((id) => id !== currentMapId).sort();
  if (candidates.length === 0) return null;

  if (residentCounts) {
    const best = Math.max(...candidates.map((id) => residentCounts.get(id) ?? 0));
    if (best > 0) {
      candidates = candidates.filter((id) => (residentCounts.get(id) ?? 0) === best);
    }
  }

  const idx = Math.abs(hashString(`${currentMapId}|cross-map-evening|${seed}`)) % candidates.length;
  return { mapId: candidates[idx], viaPortal: true };
}

/** A minimal directed map-graph edge (subset of the world's mapGraph entries). */
export interface MapGraphEdge {
  fromMapId: string;
  toMapId: string;
}

/**
 * WX-LOC-REQ-007 (spec/025 §7) — the RETURN half of cross-map travel: given the NPC's current
 * map and its own home map, pick the FIRST hop of a shortest path home over the world's
 * mapGraph. This is the counterpart to pickCrossMapEveningTarget (which sends isolated NPCs
 * OUT for the evening but had no way back — the 真机 day-12 finding: NPCs accumulated one-way
 * onto the bar map because each new day's plan resolved only against the CURRENT map).
 *
 * Deterministic (BFS with sorted neighbour expansion — no seed needed: the shortest path's
 * first hop is a structural fact, not a flavour choice). Returns:
 *  - null when already home, when homeMapId is absent/empty, or when no path exists;
 *  - otherwise the mapId of the next hop toward home (directly the home map when adjacent).
 * Pure, never throws.
 */
export function pickCrossMapReturnHop(
  currentMapId: string,
  homeMapId: string | null | undefined,
  edges: MapGraphEdge[],
): string | null {
  if (!homeMapId || homeMapId === currentMapId) return null;

  // Adjacency map with sorted neighbour lists (deterministic BFS expansion order).
  const adjacency = new Map<string, string[]>();
  for (const e of edges) {
    if (!e || typeof e.fromMapId !== "string" || typeof e.toMapId !== "string") continue;
    if (!adjacency.has(e.fromMapId)) adjacency.set(e.fromMapId, []);
    adjacency.get(e.fromMapId)!.push(e.toMapId);
  }
  for (const list of adjacency.values()) list.sort();

  // BFS from current map; record each visited map's predecessor to reconstruct the first hop.
  const prev = new Map<string, string>(); // node -> predecessor
  const visited = new Set<string>([currentMapId]);
  const queue: string[] = [currentMapId];
  while (queue.length > 0) {
    const node = queue.shift()!;
    if (node === homeMapId) {
      // Walk back from home to the node whose predecessor is the start — that's the first hop.
      let hop = homeMapId;
      while (prev.get(hop) !== currentMapId) {
        const p = prev.get(hop);
        if (!p) return null; // defensive: broken chain (shouldn't happen)
        hop = p;
      }
      return hop;
    }
    for (const next of adjacency.get(node) ?? []) {
      if (visited.has(next)) continue;
      visited.add(next);
      prev.set(next, node);
      queue.push(next);
    }
  }
  return null; // no path
}
