// server/src/agent-brain/decision/aitown-constants.ts
//
// Timing / probability constants for the free-agent decision loop.
//
// Ported VERBATIM (values unchanged) from a16z AI Town
// (https://github.com/a16z-infra/ai-town), file `convex/constants.ts`, MIT License.
// Copyright (c) a16z. Only the *values* (the felt pacing of the brain) are ported;
// the Convex engine is NOT. See docs/adr/ADR-0014-free-agent-brain.md and spec/014.
//
// Requirement: WX-BRAIN-REQ-001 (free-action decision). These encode the cooldowns
// and invite-accept probability that AI Town's `agentDoSomething` / `findConversationCandidate`
// rely on. Kept as their own module so the decision logic reads 1:1 against the source.

/** Don't talk to anyone for 15s after having a conversation. */
export const CONVERSATION_COOLDOWN = 15000;

/** Don't do another activity for 10s after doing one. */
export const ACTIVITY_COOLDOWN = 10_000;

/** Don't talk to a player within 60s of talking to them (per-pair cooldown). */
export const PLAYER_CONVERSATION_COOLDOWN = 60000;

/** Invite: accept 80% of invites that come from other agents (100% from humans). */
export const INVITE_ACCEPT_PROBABILITY = 0.8;

/** Wait for 1m for invites to be accepted. */
export const INVITE_TIMEOUT = 60000;

/** Leave a conversation if it has more than 8 messages. */
export const MAX_CONVERSATION_MESSAGES = 8;

/** Wait for at least two seconds before sending another message. */
export const MESSAGE_COOLDOWN = 2000;

/**
 * The three ambient activities an idle agent may choose (VERBATIM from AI Town
 * `constants.ts::ACTIVITIES`). Ported for parity; the WorldX decision layer maps
 * "do an activity" onto a deliberate `idle` intent (WorldX has no separate activity
 * intent in AgentIntent), preserving the descriptions/emoji as the idle reason.
 */
export const ACTIVITIES = [
  { description: "reading a book", emoji: "📖", duration: 60_000 },
  { description: "daydreaming", emoji: "🤔", duration: 60_000 },
  { description: "gardening", emoji: "🥕", duration: 60_000 },
] as const;

// ---------------------------------------------------------------------------------------------
// WX-PLAN-REQ-014 (spec/019 §"6 人小世界档") — dialogue-gate tuning for the 6-NPC living-town
// world. These are ADDITIVE: none of them replace the AI Town constants above. Reviewed against
// spec/019's target values:
//   - same-pair cooldown ≈ 2 game hours    → new PAIR_DIALOGUE_COOLDOWN_GAME_TICKS below
//     (PLAYER_CONVERSATION_COOLDOWN stays a REAL-time 60s cooldown, its original AI Town
//     semantics; nothing currently consumes a game-time pair cooldown, so this constant is
//     documented + ready for the lifecycle/relationship wiring, not yet substituted in).
//   - base accept rate 0.8                 → INVITE_ACCEPT_PROBABILITY above, unchanged (already
//     matches).
//   - town-wide concurrent sessions ≤ 2    → new MAX_CONCURRENT_BRAIN_CONVERSATIONS below,
//     enforced in step.ts's stepAiBrain loop (spec/019 WX-PLAN-AC-014.2).
//   - ≤8 messages per session              → MAX_CONVERSATION_MESSAGES above, unchanged.
//   - cold-open timeout forces a breakup   → INVITE_TIMEOUT above (60s) already covers "invite
//     not accepted in time"; this codebase's invite→walkup→participate transition (fsm.ts) is
//     resolved synchronously within one `runAutonomousConversation` call (no separate "still
//     waiting" tick state), so there is no additional idle-session timeout to add without
//     restructuring the FSM — out of scope for spec/019 (see its "明确不做" section).
// ---------------------------------------------------------------------------------------------

/**
 * WX-PLAN-REQ-014 — target same-pair dialogue cooldown for the 6-NPC world, expressed in GAME
 * ticks (2 game hours ÷ 15 game-minutes/tick = 8 ticks). Not yet wired to any cooldown check
 * (the existing PLAYER_CONVERSATION_COOLDOWN is a real-time-ms cooldown with different
 * semantics); this constant documents the spec/019 target for the relationship system's future
 * game-time-based pair cooldown and keeps the conversion auditable in one place.
 */
export const PAIR_DIALOGUE_COOLDOWN_GAME_TICKS = 8;

/**
 * WX-PLAN-REQ-014 — town-wide cap on how many autonomous conversations `stepAiBrain` may OPEN
 * in a single tick (spec/019's 6-NPC-world "全世界并发会话 ≤2" target). Enforced in step.ts:
 * once this many `start_conversation` intents have been successfully opened this tick, any
 * further `start_conversation` intent is downgraded to idle (the NPC keeps its normal
 * move_to/plan-follow behaviour and may retry the invite on a later tick — this is a per-tick
 * throttle, not a lasting penalty).
 */
export const MAX_CONCURRENT_BRAIN_CONVERSATIONS = 2;

/**
 * WX-PLAN-REQ-014 — relationship-system hook (signature only, spec/019). Given the two
 * characterIds considering a conversation, returns a value ADDED to INVITE_ACCEPT_PROBABILITY
 * before the accept roll. Not implemented here: no caller in this codebase provides a non-zero
 * implementation. `deterministicDecision` treats an absent modifier as 0 (WX-SEC-REQ-001 — the
 * relationship system, when it lands, still only ever PROPOSES a probability nudge; the
 * existing seeded roll + bridge remain the sole authority over whether a conversation opens).
 */
export type AcceptModifierFn = (a: string, b: string) => number;
