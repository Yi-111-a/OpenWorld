// server/src/agent-brain/index.ts
//
// Public surface of the free-agent brain (Phase 14, spec/014). The simulation layer
// (SimulationEngine.simulateTick) imports the gated tick step from here; the shared
// AgentIntent contract and the four Wave 2 sub-modules are re-exported for callers
// and tests.
//
// The brain NEVER writes authoritative state directly — every state change goes
// through the intent→command bridge (WX-SEC-REQ-001). Design ported from a16z AI
// Town (MIT); Convex/PixiJS NOT ported. See docs/adr/ADR-0014-free-agent-brain.md.

// The gated tick step (WX-BRAIN-REQ-005) — the ONE entrypoint the engine calls.
export {
  stepAiBrain,
  isBrainEnabled,
  DEFAULT_MAX_BRAIN_ACTIONS_PER_TICK,
  type StepAiBrainOpts,
  type StepAiBrainResult,
} from "./step.js";

// Shared intent contract.
export {
  AgentIntentSchema,
  parseAgentIntent,
  type AgentIntent,
  type AgentIntentKind,
} from "./intent-schema.js";

// Sub-module public surfaces.
export * as decision from "./decision/index.js";
export * as conversation from "./conversation/index.js";
export * as memory from "./memory/index.js";
export { dispatchIntent, type BridgeContext, type BridgeResult } from "./bridge/index.js";
