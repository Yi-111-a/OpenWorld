// server/src/agent-brain/planning/subscription.ts
//
// WX-PLAN-REQ-006 — event subscription set + perceived-event filtering.
//
// An NPC's subscription set = its current location + its workplace location + itself (events
// where it is actor/target). Perceived events are filtered to that set before being fed to
// the decision layer — cheaper prompts + stronger persona focus (plan §4.6). The relationship
// / acquaintance dimension is deferred to step 2; we expose `relatedCharacterIds` as an
// interface hook (empty for now, behaviour-equivalent). Pure, non-throwing. Spec: spec/016.

/** A minimal event shape for filtering (matches the store's event rows / SimulationEvent). */
export interface PerceivableEvent {
  actorId?: string | null;
  targetId?: string | null;
  location?: string | null;
}

/** The subscription set for one NPC. */
export interface Subscription {
  characterId: string;
  /** Location ids this NPC cares about (current + workplace). */
  locations: Set<string>;
  /** Character ids whose events this NPC receives regardless of location (self + future kin). */
  characterIds: Set<string>;
}

/**
 * Build an NPC's subscription set.
 * @param characterId          the subscriber
 * @param currentLocation      its current location id
 * @param workLocation         its primary workplace location id (may equal current / be null)
 * @param relatedCharacterIds  future relationship hook (acquaintances/kin); pass [] for step 1
 */
export function subscriptionFor(
  characterId: string,
  currentLocation: string | null | undefined,
  workLocation: string | null | undefined,
  relatedCharacterIds: string[] = [],
): Subscription {
  const locations = new Set<string>();
  if (currentLocation) locations.add(currentLocation);
  if (workLocation) locations.add(workLocation);
  const characterIds = new Set<string>([characterId, ...relatedCharacterIds]);
  return { characterId, locations, characterIds };
}

/**
 * Filter perceived events to those relevant to a subscription: an event is kept iff its
 * location ∈ subscription.locations, OR its actor/target ∈ subscription.characterIds.
 * Everything else is pruned. Pure; returns a new array.
 */
export function filterPerceivedEvents<T extends PerceivableEvent>(
  events: T[],
  subscription: Subscription,
): T[] {
  return events.filter((e) => {
    if (e.location && subscription.locations.has(e.location)) return true;
    if (e.actorId && subscription.characterIds.has(e.actorId)) return true;
    if (e.targetId && subscription.characterIds.has(e.targetId)) return true;
    return false;
  });
}
