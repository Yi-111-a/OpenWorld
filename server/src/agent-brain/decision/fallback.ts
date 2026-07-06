// server/src/agent-brain/decision/fallback.ts
//
// PURE, SEEDED deterministic fallback for the free-agent decision (WX-BRAIN-REQ-001).
//
// Design provenance: adapted from a16z AI Town (https://github.com/a16z-infra/ai-town),
// MIT License — `convex/aiTown/agentOperations.ts::agentDoSomething` (wander vs.
// invite), `convex/aiTown/agent.ts::findConversationCandidate` (nearest eligible peer +
// per-pair cooldown), `convex/constants.ts` (cooldowns / probabilities). AI Town's
// original decision is deterministic randomness + cooldowns (it flags `// TODO: have
// LLM choose the activity & emoji`), so it ports cleanly to a pure seeded function.
// The Convex engine / scheduler / db are NOT ported. See ADR-0014 / spec/014.
//
// Guarantees (WX-BRAIN-AC-001):
//  - Never throws; never reads Date.now / Math.random (all randomness is seeded).
//  - Returns an AgentIntent with kind ∈ {move_to, start_conversation, idle}.
//  - `move_to` coords are integers clamped to the map interior [1..w-2] x [1..h-2].
//  - `start_conversation` targets the NEAREST eligible peer (same map, not controlled,
//    not self, not within the per-pair PLAYER_CONVERSATION_COOLDOWN).
//  - A controlled deciding agent (or one with no legal move) degrades to deterministic idle.

import type { AgentIntent } from "../intent-schema.js";
import {
  CONVERSATION_COOLDOWN,
  PLAYER_CONVERSATION_COOLDOWN,
  INVITE_ACCEPT_PROBABILITY,
} from "./aitown-constants.js";
import type { DecisionInput, PerceivedPeer } from "./types.js";

/**
 * mulberry32 — small deterministic PRNG (same family the offline harness uses).
 * Given the same 32-bit seed it yields the same [0,1) sequence on every platform.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * wanderDestination — VERBATIM from AI Town `agentOperations.ts::wanderDestination`:
 * `{ x: 1 + Math.floor(Math.random() * (width - 2)), y: 1 + Math.floor(...) }`.
 * Here the RNG is seeded (not Math.random) so the destination is reproducible, and the
 * result is additionally clamped to guarantee the schema's in-bounds contract even for
 * degenerate map sizes (width/height < 3).
 */
export function wanderDestination(
  bounds: { width: number; height: number },
  rand: () => number,
): { x: number; y: number } {
  const w = Math.max(3, Math.floor(bounds.width));
  const h = Math.max(3, Math.floor(bounds.height));
  const x = 1 + Math.floor(rand() * (w - 2));
  const y = 1 + Math.floor(rand() * (h - 2));
  return { x: clampInterior(x, w), y: clampInterior(y, h) };
}

function clampInterior(v: number, size: number): number {
  const lo = 1;
  const hi = Math.max(1, Math.floor(size) - 2);
  const iv = Math.round(v);
  if (iv < lo) return lo;
  if (iv > hi) return hi;
  return iv;
}

/** A move_to coordinate is legal iff it lands in the interior [1..w-2] x [1..h-2]. */
export function isInBounds(
  x: number,
  y: number,
  bounds: { width: number; height: number },
): boolean {
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    x >= 1 &&
    x <= bounds.width - 2 &&
    y >= 1 &&
    y <= bounds.height - 2
  );
}

/**
 * findConversationCandidate — VERBATIM logic from AI Town
 * `aiTown/agent.ts::findConversationCandidate`: skip any peer still inside the
 * per-pair PLAYER_CONVERSATION_COOLDOWN, then return the NEAREST remaining peer.
 * Additionally (WorldX red line) excludes self and any player-controlled peer.
 * Ties broken deterministically by characterId so selection is byte-stable.
 *
 * WX-REL-REQ-007 (spec/031 §3) — the effective per-pair cooldown is
 * `PLAYER_CONVERSATION_COOLDOWN * (p.cooldownMultiplier ?? 1.0)`: friends/lovers
 * (multiplier 0.5) become eligible sooner, enemies (1.5) later. A peer with no
 * `cooldownMultiplier` (the default, and the only value ever supplied before this
 * field existed) behaves EXACTLY as before (WX-REL-AC-007c).
 */
export function findConversationCandidate(
  input: DecisionInput,
): PerceivedPeer | undefined {
  const eligible = input.peers.filter((p) => {
    if (p.characterId === input.selfId) return false; // never self
    if (p.controlled) return false; // controlled peers are off-limits
    const effectiveCooldown = PLAYER_CONVERSATION_COOLDOWN * (p.cooldownMultiplier ?? 1.0);
    if (
      p.lastConversedAt !== undefined &&
      input.now < p.lastConversedAt + effectiveCooldown
    ) {
      return false; // per-pair cooldown (relationship-adjusted)
    }
    return true;
  });
  if (eligible.length === 0) return undefined;

  let best: PerceivedPeer | undefined;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const p of eligible) {
    const dx = p.x - input.selfX;
    const dy = p.y - input.selfY;
    const dist = dx * dx + dy * dy; // squared distance is fine for nearest
    if (
      dist < bestDist ||
      (dist === bestDist && (best === undefined || p.characterId < best.characterId))
    ) {
      best = p;
      bestDist = dist;
    }
  }
  return best;
}

function idle(reason: string): AgentIntent {
  return { kind: "idle", reason };
}

/**
 * deterministicDecision — the pure seeded fallback. This is what the brain emits
 * whenever it is offline / has no LLM / the LLM output failed to parse, and it is
 * ALWAYS what runs for reproducibility assertions. Never throws.
 *
 * Decision shape mirrors AI Town `agentDoSomething`:
 *  - controlled self → idle (a controlled character is never a decision subject).
 *  - just left a conversation / recently attempted an invite → wander (move_to).
 *  - otherwise, if a nearest eligible peer exists → start_conversation with them
 *    (gated by INVITE_ACCEPT_PROBABILITY + the optional WX-PLAN-REQ-014 acceptModifier,
 *    using the seeded RNG, matching AI Town's probabilistic invite), else wander.
 *  - no eligible peer / probability declined → wander (move_to interior coord).
 */
export function deterministicDecision(input: DecisionInput): AgentIntent {
  if (input.selfControlled) {
    return idle("controlled character is not a decision subject");
  }

  // WX-MOOD-REQ-002 (spec/031 §4, 中度阈值) — mood too low to initiate: this ONLY blocks the
  // deciding agent from being the one who starts a conversation this tick (it never even
  // reaches findConversationCandidate below). It does NOT affect whether this agent ACCEPTS an
  // invitation from someone else — that is a separate code path elsewhere (acceptModifier /
  // cooldownModifier), untouched by this early-return.
  if (input.moodBelowMajorThreshold) {
    return idle("mood too low to initiate");
  }

  const rand = mulberry32(input.seed);

  const justLeftConversation =
    input.lastConversationAt !== undefined &&
    input.now < input.lastConversationAt + CONVERSATION_COOLDOWN;
  const recentlyAttemptedInvite =
    input.lastInviteAttemptAt !== undefined &&
    input.now < input.lastInviteAttemptAt + CONVERSATION_COOLDOWN;

  // Cooling down from a recent social action → just wander somewhere.
  if (justLeftConversation || recentlyAttemptedInvite) {
    const dest = wanderDestination(input.bounds, rand);
    return { kind: "move_to", target: { x: dest.x, y: dest.y } };
  }

  // Otherwise consider inviting the nearest eligible peer (probabilistic, seeded).
  const candidate = findConversationCandidate(input);
  if (candidate) {
    // WX-PLAN-REQ-014 — relationship-system hook: input.acceptModifier is undefined for every
    // caller in this codebase today, so `?? 0` keeps this byte-identical to the pre-hook
    // behaviour. A future caller may inject a (characterId,characterId)=>number nudge.
    const modifier = input.acceptModifier?.(input.selfId, candidate.characterId) ?? 0;
    const acceptThreshold = INVITE_ACCEPT_PROBABILITY + modifier;
    if (rand() < acceptThreshold) {
      return { kind: "start_conversation", targetId: candidate.characterId };
    }
  }

  // No one to talk to (or invite declined) → wander to an in-bounds destination.
  const dest = wanderDestination(input.bounds, rand);
  return { kind: "move_to", target: { x: dest.x, y: dest.y } };
}
