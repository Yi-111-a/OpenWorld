// server/src/agent-brain/decision/types.ts
//
// Input/output value types for the free-agent decision (WX-BRAIN-REQ-001, WX-PLAN-REQ-014).
//
// Design provenance: the free-agent decision model (wander vs. invite-to-talk,
// nearest-eligible-peer candidate selection, per-pair conversation cooldown) is
// adapted from a16z AI Town (https://github.com/a16z-infra/ai-town), MIT License.
// See docs/adr/ADR-0014-free-agent-brain.md and spec/014.
//
// These are plain data (no Convex, no DB handle). The simulation layer (SA-8)
// builds a DecisionInput from WorldX's authoritative world/character state and
// passes it to `decide(...)`; the brain returns an AgentIntent and NEVER writes
// state itself (WX-SEC-REQ-001).

import type { AcceptModifierFn } from "./aitown-constants.js";

/** A peer the deciding agent can perceive on the same map. */
export interface PerceivedPeer {
  /** Stable character id. */
  characterId: string;
  /** Current position (integer grid/pixel coords), used for nearest selection. */
  x: number;
  y: number;
  /** True if this peer is currently player-controlled — never a valid target. */
  controlled: boolean;
  /**
   * Real-timestamp (ms) the deciding agent last finished a conversation WITH this
   * peer, or undefined if never. Used for the per-pair PLAYER_CONVERSATION_COOLDOWN.
   */
  lastConversedAt?: number;
  /**
   * WX-REL-REQ-007 (spec/031 §3) — optional multiplier applied to
   * PLAYER_CONVERSATION_COOLDOWN for THIS specific pair, derived by the caller from
   * `cooldownModifier(relationshipLabel)` (core/relationship.ts). Omitted (the default,
   * and the behaviour for every caller before this field existed) → treated as 1.0,
   * i.e. byte-identical to the pre-existing flat-cooldown behaviour (WX-REL-AC-007c).
   */
  cooldownMultiplier?: number;
}

/** Rectangular walkable bounds of the current map (inclusive interior). */
export interface MapBounds {
  width: number;
  height: number;
}

/**
 * Everything the pure decision needs. Assembled by the caller from WorldX state.
 * All fields are plain data so the decision is a deterministic pure function of
 * (input, seed) — no wall-clock reads, no unseeded RNG inside the brain.
 */
export interface DecisionInput {
  /** The deciding agent's own character id. */
  selfId: string;
  /** The deciding agent's own current position. */
  selfX: number;
  selfY: number;
  /** True if the deciding agent is itself player-controlled (then it must not act). */
  selfControlled: boolean;
  /** Map bounds; `move_to` coords are clamped to the interior [1..width-2] x [1..height-2]. */
  bounds: MapBounds;
  /** Same-map peers this agent perceives. */
  peers: PerceivedPeer[];
  /**
   * Real-time "now" (ms) — supplied by the caller (the sim layer already stubs
   * Date.now under the offline harness). The brain does not read Date.now itself,
   * keeping the decision a pure function of its inputs.
   */
  now: number;
  /**
   * Real-timestamp (ms) this agent last finished ANY conversation, or undefined.
   * Drives CONVERSATION_COOLDOWN (don't immediately re-initiate).
   */
  lastConversationAt?: number;
  /**
   * Real-timestamp (ms) this agent last attempted an invite, or undefined.
   * Drives CONVERSATION_COOLDOWN on repeated invite attempts.
   */
  lastInviteAttemptAt?: number;
  /**
   * Deterministic per-agent seed. Same seed + same input → byte-equal intent.
   * The sim layer derives this from a world seed + tick + agent id.
   */
  seed: number;
  /**
   * WX-PLAN-REQ-014 — optional relationship-system hook (spec/019). Omitted (the default,
   * and the ONLY path any current caller uses) → behaves exactly as before this field existed
   * (deterministicDecision treats a missing modifier as +0). Presence lets a future caller
   * nudge the invite-accept roll based on the relationship between selfId and the candidate;
   * this codebase provides no non-zero implementation.
   */
  acceptModifier?: AcceptModifierFn;
  /**
   * WX-MOOD-REQ-002 (spec/031 §4, 中度阈值) — set true when the deciding agent's own mood is
   * below its `effectiveThresholds(...).major`. Blocks ONLY this agent from being the one who
   * INITIATES a conversation this tick (deterministicDecision returns idle immediately, before
   * even considering `findConversationCandidate`). Does NOT affect whether this agent ACCEPTS
   * an invitation from someone else — that path is a separate acceptModifier/cooldownModifier
   * flow elsewhere and is untouched by this field. Omitted (the default, and the behaviour for
   * every caller before this field existed) → exactly as before (WX-MOOD-AC-002f).
   */
  moodBelowMajorThreshold?: boolean;
}
