// server/src/agent-brain/decision/decide.ts
//
// Free-action decision entrypoint (WX-BRAIN-REQ-001). This is the ONE function the
// simulation layer (SA-8) calls per eligible agent per tick.
//
// Design provenance: a16z AI Town (https://github.com/a16z-infra/ai-town), MIT License —
// see fallback.ts / prompt.ts / aitown-constants.ts for the ported decision model.
// See docs/adr/ADR-0014-free-agent-brain.md and spec/014.
//
// Contract:
//  - Returns an AgentIntent with kind ∈ {move_to, start_conversation, idle} that ALWAYS
//    passes AgentIntentSchema (validated via parseAgentIntent before return).
//  - OFFLINE (WX_OFFLINE=1 or no LLM key, or no client supplied): returns a deterministic,
//    seed-reproducible intent from the pure fallback. Same seed + same input → byte-equal
//    intent every time. Never a network request, never throws.
//  - ONLINE: the LLM only PROPOSES an intent; on any error / unparseable / illegal proposal
//    the result degrades to the deterministic idle fallback. The LLM never writes state
//    (WX-SEC-REQ-001) — it hands back an AgentIntent the bridge later validates + routes.
//  - Controlled deciding agent → deterministic idle (never a decision subject).

import type { ZodSchema } from "zod";
import type { AgentIntent } from "../intent-schema.js";
import { parseAgentIntent } from "../intent-schema.js";
import { isOfflineLLM } from "../../llm/offline-provider.js";
import type { LLMConfig } from "../../types/index.js";
import { deterministicDecision } from "./fallback.js";
import type { DecisionInput } from "./types.js";
import {
  BRAIN_DECISION_TASK_TYPE,
  DecisionLLMSchema,
  buildDecisionMessages,
  intentFromLLM,
} from "./prompt.js";

/** Minimal structural interface for the LLM client (matches LLMClient.call). */
export interface DecisionLLMClient {
  call<T>(params: {
    messages: { role: "system" | "user" | "assistant"; content: string }[];
    schema: ZodSchema<T>;
    options: { taskType: string; characterId?: string; temperature?: number };
  }): Promise<{ data: T }>;
}

export interface DecideDeps {
  /** Optional real-LLM client. Omit (or run offline) → pure deterministic fallback. */
  llmClient?: DecisionLLMClient;
  /** LLM config used only to detect offline mode (mirrors LLMClient's own gate). */
  llmConfig?: LLMConfig;
}

/**
 * Guarantee a schema-valid AgentIntent. `deterministicDecision` already returns a
 * valid shape, but we route EVERYTHING through parseAgentIntent so the return type is
 * proven against the shared contract; a (defensive) parse failure degrades to idle.
 */
function ensureValid(candidate: unknown, reasonIfInvalid: string): AgentIntent {
  const parsed = parseAgentIntent(candidate);
  if (parsed) return parsed;
  return { kind: "idle", reason: reasonIfInvalid };
}

/**
 * decide — the exported decision entrypoint SA-8 should call.
 *
 * @param input  Plain-data perception + seed assembled from WorldX authoritative state.
 * @param deps   Optional LLM client + config. When absent or offline, the pure seeded
 *               fallback runs (deterministic, no network).
 * @returns      A validated AgentIntent (kind ∈ {move_to, start_conversation, idle}).
 */
export async function decide(
  input: DecisionInput,
  deps: DecideDeps = {},
): Promise<AgentIntent> {
  // A controlled character is never a decision subject — short-circuit to idle
  // BEFORE any LLM consideration (WX-BRAIN-AC-001).
  if (input.selfControlled) {
    return { kind: "idle", reason: "controlled character is not a decision subject" };
  }

  const offline = isOfflineLLM(deps.llmConfig) || !deps.llmClient;

  // OFFLINE / no client: deterministic seeded fallback (this is also the reproducibility
  // path asserted by the tests). Mirror of the AI Town free-action decision.
  if (offline) {
    return ensureValid(
      deterministicDecision(input),
      "offline deterministic fallback",
    );
  }

  // ONLINE: let the LLM PROPOSE an intent. Any failure → deterministic idle fallback.
  try {
    const result = await deps.llmClient!.call({
      messages: buildDecisionMessages(input),
      schema: DecisionLLMSchema,
      options: {
        taskType: BRAIN_DECISION_TASK_TYPE,
        characterId: input.selfId,
        temperature: 0.7,
      },
    });
    const normalised = intentFromLLM(result.data, input);
    const parsed = parseAgentIntent(normalised);
    if (parsed) return parsed;
    // Unparseable / illegal LLM proposal → deterministic idle (never wander on garbage).
    return { kind: "idle", reason: "llm proposal rejected" };
  } catch {
    // Never let an LLM failure break the decision — deterministic idle.
    return { kind: "idle", reason: "llm decision failed" };
  }
}
