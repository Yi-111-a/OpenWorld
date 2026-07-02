// server/src/agent-brain/conversation/index.ts
//
// Autonomous conversation lifecycle — public entrypoints for the free-agent brain.
//
// Design ported from a16z AI Town (MIT License; see prompts.ts / fsm.ts / lifecycle.ts
// for full provenance). Requirement: WX-BRAIN-REQ-002. Spec: spec/014.
//
// SA-8 drives autonomous conversations via `runAutonomousConversation` and selects
// eligible peers via `findConversationCandidate` (both from ./lifecycle). The FSM
// primitives and prompt builders are re-exported for finer-grained wiring / tests.

export {
  runAutonomousConversation,
  findConversationCandidate,
  MAX_CONVERSATION_MESSAGES,
  type ConversationParticipant,
  type ConversationOutcome,
  type LifecycleTurn,
  type MemoryWriter,
  type TurnGenerator,
  type RunConversationOptions,
  type PairCooldownLookup,
} from "./lifecycle.js";

export {
  createConversation,
  stepConversation,
  shouldLeave,
  requestLeave,
  recordTurn,
  INVITE_ACCEPT_PROBABILITY,
  CONVERSATION_DISTANCE,
  PLAYER_CONVERSATION_COOLDOWN,
  CONVERSATION_COOLDOWN,
  INVITE_TIMEOUT,
  type ConversationState,
  type ConversationStatus,
  type TransitionContext,
} from "./fsm.js";

export {
  buildStartPrompt,
  buildContinuePrompt,
  buildLeavePrompt,
  stopWords,
  trimContentPrefix,
  type ConversationPromptData,
  type ConversationMessage,
  type AssembledPrompt,
  type RelatedMemory,
  type PromptMessage,
} from "./prompts.js";
