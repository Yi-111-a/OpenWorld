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
