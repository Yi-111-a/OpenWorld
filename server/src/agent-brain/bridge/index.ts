// server/src/agent-brain/bridge/index.ts
// Public surface of the intent→command bridge (WX-BRAIN-REQ-004).
// SA-8's stepAiBrain imports { dispatchIntent, type BridgeContext } from here.

export {
  dispatchIntent,
  MAX_BRAIN_CONVERSATION_TURNS,
  type BridgeContext,
  type BridgeResult,
} from "./intent-bridge.js";
