// server/src/agent-brain/decision/index.ts
//
// Public surface of the free-agent decision module (WX-BRAIN-REQ-001).
//
// SA-8 (simulation integration) should import `decide` from here and pass a
// DecisionInput assembled from WorldX authoritative state. The brain only proposes
// an AgentIntent; the bridge routes it through commands+rules+events (WX-SEC-REQ-001).
//
// Provenance: decision model adapted from a16z AI Town (MIT). See ADR-0014 / spec/014.

export { decide } from "./decide.js";
export type { DecideDeps, DecisionLLMClient } from "./decide.js";
export {
  deterministicDecision,
  findConversationCandidate,
  wanderDestination,
  isInBounds,
} from "./fallback.js";
export type {
  DecisionInput,
  PerceivedPeer,
  MapBounds,
} from "./types.js";
export {
  BRAIN_DECISION_TASK_TYPE,
  buildDecisionMessages,
  intentFromLLM,
  DecisionLLMSchema,
} from "./prompt.js";
export type { DecisionLLMOutput } from "./prompt.js";
export {
  CONVERSATION_COOLDOWN,
  PLAYER_CONVERSATION_COOLDOWN,
  INVITE_ACCEPT_PROBABILITY,
  MAX_CONVERSATION_MESSAGES,
  MESSAGE_COOLDOWN,
  ACTIVITY_COOLDOWN,
  INVITE_TIMEOUT,
  PAIR_DIALOGUE_COOLDOWN_GAME_TICKS,
  MAX_CONCURRENT_BRAIN_CONVERSATIONS,
} from "./aitown-constants.js";
export type { AcceptModifierFn } from "./aitown-constants.js";
