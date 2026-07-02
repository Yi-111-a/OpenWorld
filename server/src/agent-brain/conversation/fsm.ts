// server/src/agent-brain/conversation/fsm.ts
//
// Conversation lifecycle finite-state machine, ported from a16z AI Town.
//
// Source: github.com/a16z-infra/ai-town — convex/aiTown/agent.ts + convex/aiTown/conversation.ts
// (MIT License). Copyright (c) a16z. Licensed under the MIT License.
// Only the deterministic membership-status transitions (invited → walkingOver →
// participating → left) and the timing constants are ported; the Convex `Game`
// world model / scheduler are replaced by WorldX's own world + a pure step function.
//
// Requirement: WX-BRAIN-REQ-002. Spec: spec/014. AC: WX-BRAIN-AC-002.
// Every transition is a PURE function of (state, context) so it is deterministic
// and testable (WX-BRAIN-AC-002 "每步转移由纯函数决定、确定性").

// --- timing / behaviour constants (verbatim from AI Town convex/constants.ts) ---

/** Invite 80% of invites that come from other agents (humans always accepted). */
export const INVITE_ACCEPT_PROBABILITY = 0.8;
/** Distance (grid units) at which two walkers are "close enough" to participate. */
export const CONVERSATION_DISTANCE = 1.3;
/** Don't talk to a player within 60s of talking to them (per-pair cooldown). */
export const PLAYER_CONVERSATION_COOLDOWN = 60000;
/** Don't talk to anyone for 15s after having a conversation. */
export const CONVERSATION_COOLDOWN = 15000;
/** Give up walking over to an invite after 60s. */
export const INVITE_TIMEOUT = 60000;
/** Leave a conversation if it has more than 8 messages. */
export const MAX_CONVERSATION_MESSAGES = 8;

/** Membership status inside a conversation (AI Town conversation.ts). */
export type ConversationStatus = "invited" | "walkingOver" | "participating" | "left";

/** Immutable-ish lifecycle state for one autonomous conversation. */
export interface ConversationState {
  initiatorId: string;
  inviteeId: string;
  status: ConversationStatus;
  /** How many turns have been spoken so far. */
  messageCount: number;
  /** Reason the conversation ended (set when status === "left"). */
  endReason?: string;
}

/** Inputs the pure transition needs each step. */
export interface TransitionContext {
  /** Deterministic 0..1 value used for the 0.8 invite-accept probability. */
  acceptRoll: number;
  /** Current grid distance between the two participants. */
  distance: number;
  /** Whether the invitee is human-controlled (humans accept 100%). */
  inviteeIsHuman: boolean;
}

/** Create the initial state: an invitation just went out. */
export function createConversation(initiatorId: string, inviteeId: string): ConversationState {
  return {
    initiatorId,
    inviteeId,
    status: "invited",
    messageCount: 0,
  };
}

/**
 * Advance the lifecycle by one deterministic step.
 * Mirrors AI Town's per-tick agent handling of conversation membership:
 *   invited      → accept (walkingOver) if human OR acceptRoll < 0.8, else left (rejected)
 *   walkingOver  → participating once distance < CONVERSATION_DISTANCE
 *   participating→ left once messageCount > MAX_CONVERSATION_MESSAGES (handled by caller
 *                  via requestLeave; this fn only handles the invite/walk transitions)
 * Pure: same (state, ctx) always yields the same next state.
 */
export function stepConversation(
  state: ConversationState,
  ctx: TransitionContext,
): ConversationState {
  switch (state.status) {
    case "invited": {
      const accepted = ctx.inviteeIsHuman || ctx.acceptRoll < INVITE_ACCEPT_PROBABILITY;
      if (!accepted) {
        return { ...state, status: "left", endReason: "invite_rejected" };
      }
      return { ...state, status: "walkingOver" };
    }
    case "walkingOver": {
      if (ctx.distance < CONVERSATION_DISTANCE) {
        return { ...state, status: "participating" };
      }
      return state; // keep walking
    }
    case "participating":
    case "left":
    default:
      return state;
  }
}

/**
 * Should the conversation end now? True once the AI Town message cap is reached.
 * (WX-BRAIN-AC-002: end after ≤ MAX_CONVERSATION_MESSAGES(8) turns.)
 */
export function shouldLeave(state: ConversationState): boolean {
  return (
    state.status === "participating" &&
    state.messageCount >= MAX_CONVERSATION_MESSAGES
  );
}

/** Explicitly transition to the left state (double-sided memory write follows). */
export function requestLeave(
  state: ConversationState,
  endReason = "natural_end",
): ConversationState {
  return { ...state, status: "left", endReason };
}

/** Record that one more turn was spoken. */
export function recordTurn(state: ConversationState): ConversationState {
  return { ...state, messageCount: state.messageCount + 1 };
}
