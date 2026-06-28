// Pure proximity model for the F-interaction (Phase 3). Decides whether the
// controlled character is close enough to a target to offer "interact" vs
// "approach". This is a UI affordance ONLY — the server remains the final
// authority on whether an interaction is allowed.
//
// Coordinate unit is PIXELS: /api/characters x/y and window.__WX_CONTROL__ x/y
// are both world/sprite pixel coordinates (same space). Screen coordinates are
// NEVER mixed in here.

/** UI-only "close enough to talk" radius, in world pixels. NPCs wander
 * client-side, so a tight radius made F hard to land; widened to a comfortable
 * "in the same spot" distance. The server does no distance check, so this only
 * gates the affordance, never the action. */
export const INTERACTION_RADIUS_PX = 320;

export interface Positioned {
  mapId?: string | null;
  x?: number | null;
  y?: number | null;
}

export type NearbyReason =
  | "ok"
  | "no_controlled_character"
  | "no_target"
  | "same_character"
  | "different_map"
  | "too_far"
  | "missing_position";

export interface NearbyInteractionState {
  sameMap: boolean;
  distance: number | null;
  isNearby: boolean;
  canAttemptInteraction: boolean;
  reason: NearbyReason;
}

export interface EvaluateInput {
  controlledId: string | null;
  targetId: string | null;
  controlled: Positioned | null;
  target: Positioned | null;
  radius?: number;
  /** When false (single-map world), map ids are not compared. */
  multiMap?: boolean;
}

function hasPos(p: Positioned | null): p is Positioned & { x: number; y: number } {
  return !!p && typeof p.x === "number" && typeof p.y === "number";
}

export function evaluateInteractionDistance(input: EvaluateInput): NearbyInteractionState {
  const radius = input.radius ?? INTERACTION_RADIUS_PX;
  const base = { sameMap: false, distance: null as number | null, isNearby: false };

  if (!input.controlledId)
    return { ...base, canAttemptInteraction: false, reason: "no_controlled_character" };
  if (!input.targetId)
    return { ...base, canAttemptInteraction: false, reason: "no_target" };
  if (input.controlledId === input.targetId)
    return { ...base, canAttemptInteraction: false, reason: "same_character" };

  const sameMap =
    !input.multiMap ||
    (input.controlled?.mapId ?? null) === (input.target?.mapId ?? null);
  if (!sameMap)
    return { sameMap: false, distance: null, isNearby: false, canAttemptInteraction: false, reason: "different_map" };

  if (!hasPos(input.controlled) || !hasPos(input.target))
    return { sameMap: true, distance: null, isNearby: false, canAttemptInteraction: false, reason: "missing_position" };

  const dx = input.controlled.x - input.target.x;
  const dy = input.controlled.y - input.target.y;
  const distance = Math.hypot(dx, dy);
  const isNearby = distance <= radius;

  return {
    sameMap: true,
    distance,
    isNearby,
    canAttemptInteraction: isNearby,
    reason: isNearby ? "ok" : "too_far",
  };
}

export interface NearestCandidate extends Positioned {
  id: string;
}

/**
 * Pick the nearest interactable target for an F press with no explicit
 * selection: same map as the controller, within radius, not the controller
 * itself. Returns null when none qualifies. Pure — caller supplies positions.
 */
export function findNearestInteractable(
  controlledId: string | null,
  controlled: Positioned | null,
  candidates: NearestCandidate[],
  opts: { radius?: number; multiMap?: boolean } = {},
): string | null {
  if (!controlledId || !hasPos(controlled)) return null;
  const radius = opts.radius ?? INTERACTION_RADIUS_PX;

  let bestId: string | null = null;
  let bestDist = Infinity;
  for (const c of candidates) {
    if (c.id === controlledId) continue;
    if (opts.multiMap && (c.mapId ?? null) !== (controlled.mapId ?? null)) continue;
    if (!hasPos(c)) continue;
    const d = Math.hypot(controlled.x - c.x, controlled.y - c.y);
    if (d <= radius && d < bestDist) {
      bestDist = d;
      bestId = c.id;
    }
  }
  return bestId;
}
