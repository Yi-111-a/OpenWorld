// server/src/simulation/brain-online-deps.ts
//
// Wires the Phase-14 free-agent brain (agent-brain/step.ts) to the REAL LLM client when
// the server is running online. Fixes a long-standing gap: simulation-engine.ts's call
// to `stepAiBrain` never passed `decideDeps` / `conversationTurnGenerator` /
// `reflectionClient` / `dailyPlanClient`, so the brain's own decisions/conversations/
// reflections/daily-plans ALWAYS ran through their offline-deterministic fallbacks even
// when the server was started online — while a SEPARATE upstream system (DecisionMaker /
// DialogueGenerator, wired directly in SimulationEngine's constructor) genuinely called
// the real LLM. That's the "双大脑未收敛" gap noted since the living-town research: two
// independent decision/conversation systems, only one of which was ever LLM-backed.
//
// This module is the missing wiring, built as a small set of factory functions so
// simulation-engine.ts stays thin and each adapter is independently unit-testable.
//
// Red line preserved: OFFLINE (WX_OFFLINE=1 or no api key) → every factory returns
// `undefined`, so `stepAiBrainOpts` gets the SAME `undefined` fields as before this
// change — byte-identical offline behaviour, zero test breakage. Only ONLINE gets new
// real adapters. Every adapter degrades to its caller's own offline/placeholder path on
// any error (never throws into the tick).

import { z } from "zod";
import type { LLMClient } from "../llm/llm-client.js";
import { isOfflineLLM } from "../llm/offline-provider.js";
import type { DecideDeps } from "../agent-brain/decision/index.js";
import type { AssembledPrompt } from "../agent-brain/conversation/index.js";
import type { ReflectionClient } from "../agent-brain/step.js";
import type { DailyPlanClient } from "../agent-brain/planning/index.js";
import type { ReflectionStatement } from "../agent-brain/memory/reflect.js";

/** True when the given client would currently take the offline path (mirrors LLMClient.call's own gate). */
export function isBrainOnline(llmClient: LLMClient): boolean {
  return !isOfflineLLM(llmClient.getConfig());
}

/**
 * `decide()`'s own DecideDeps — passing the client + its OWN config lets `decide()`'s
 * internal `isOfflineLLM` gate agree with this module's gate (no duplicated env parsing).
 */
export function buildDecideDeps(llmClient: LLMClient): DecideDeps | undefined {
  if (!isBrainOnline(llmClient)) return undefined;
  return { llmClient, llmConfig: llmClient.getConfig() };
}

const CONVERSATION_TURN_TASK_TYPE = "brain_conversation_turn";
const ConversationTurnSchema = z.object({ content: z.string().min(1) });

/**
 * Real conversation-turn generator for the brain's autonomous conversation lifecycle
 * (a16z-AI-Town-ported FSM in agent-brain/conversation/lifecycle.ts). `AssembledPrompt`'s
 * messages (see conversation/prompts.ts) are written for RAW-completion APIs (the model is
 * meant to simply continue writing after `lastPrompt`, e.g. `"老周 to 苏姐:"`) — they carry
 * NO instruction about JSON output. `llmClient.call` only speaks schema/JSON (WX-BRAIN-AC-015
 * regression root cause #2: without an explicit "respond with this JSON shape" instruction,
 * DeepSeek's json_object mode returns *some* JSON, but rarely the `{"content": "..."}` shape
 * our schema requires — every call failed `content: Required` in the first pass of this fix).
 * We therefore append ONE more instruction message (not part of the ported prompt) that
 * tells the model exactly what to produce, referencing `lastPrompt` so it still knows whose
 * turn it is. lifecycle.ts already treats a throw / empty string as "fall back to the
 * offline placeholder line" (WX-BRAIN-REQ-002), so this function needs no fallback of its own.
 */
export function buildConversationTurnGenerator(
  llmClient: LLMClient,
): ((prompt: AssembledPrompt) => Promise<string>) | undefined {
  if (!isBrainOnline(llmClient)) return undefined;
  return async (prompt: AssembledPrompt): Promise<string> => {
    const result = await llmClient.call({
      messages: [
        ...prompt.messages,
        {
          role: "user" as const,
          content:
            `Write ONLY the next line for "${prompt.lastPrompt}" — one short, in-character ` +
            "conversational sentence continuing the dialogue above (no stage directions, no " +
            "meta-commentary, no repeating the speaker prefix, same language as the conversation). " +
            'Respond with ONLY this JSON, nothing else: {"content": "<the line>"}.',
        },
      ],
      schema: ConversationTurnSchema,
      options: { taskType: CONVERSATION_TURN_TASK_TYPE, temperature: 0.85 },
    });
    return result.data.content;
  };
}

const BRAIN_REFLECTION_TASK_TYPE = "brain_reflection";
// WX-BRAIN-AC-015 regression root cause #1: every OTHER schema in this codebase
// (output-schemas.ts) wraps its payload in a top-level z.object — `llmClient.call`'s
// json_object mode expects a JSON *object*, not a bare array. The original
// `z.array(...)` here failed 100% of calls ("Expected array, received object"), and
// each failure retried (2x, appending the bad response + a correction message each
// time) before finally throwing — burning ~2M+ prompt tokens for zero successes in the
// first pass of this fix. Wrapping in `{ insights: [...] }` matches convention and
// actually validates.
const ReflectionOutputSchema = z.object({
  insights: z.array(
    z.object({
      insight: z.string(),
      statementIds: z.array(z.number()),
    }),
  ),
});

/**
 * Real reflection client (WX-BRAIN-REQ-008). `reflect()` (agent-brain/memory/reflect.ts)
 * tolerates either a JSON string or an already-parsed array — we unwrap `.insights` and
 * return the bare array it expects. Any LLM/schema failure is left to bubble to step.ts's
 * own try/catch (which already degrades a thrown reflect() to "no insights", never
 * breaking the tick).
 */
export function buildReflectionClient(llmClient: LLMClient): ReflectionClient | undefined {
  if (!isBrainOnline(llmClient)) return undefined;
  return {
    async reflect(params: { characterId: string; name: string; statements: ReflectionStatement[] }) {
      const numbered = params.statements
        .map((s, i) => `[${i}] (importance ${s.importance}) ${s.description}`)
        .join("\n");
      const result = await llmClient.call({
        messages: [
          {
            role: "system" as const,
            content:
              "You reflect on a character's recent memories and produce 1-5 high-level insights. " +
              "Each insight cites the statement indices (0-based) that support it. " +
              'Respond with ONLY this JSON, nothing else: {"insights":[{"insight":"...","statementIds":[0,2]}]}. ' +
              "Write insights in the same language as the statements.",
          },
          {
            role: "user" as const,
            content: `Character: ${params.name} (${params.characterId})\nRecent statements:\n${numbered}`,
          },
        ],
        schema: ReflectionOutputSchema,
        options: { taskType: BRAIN_REFLECTION_TASK_TYPE, characterId: params.characterId, temperature: 0.6 },
      });
      return result.data.insights;
    },
  };
}

const DAILY_PLAN_TASK_TYPE = "daily_plan";
const DailyPlanPersonalizeSchema = z.object({
  items: z.array(
    z.object({
      period: z.enum(["morning", "midday", "afternoon", "evening", "night"]),
      plan: z.string(),
      motivation: z.string().optional(),
      location: z.string().optional(),
    }),
  ),
});

/**
 * Real daily-plan personalization client (WX-PLAN-REQ-002). The template plan is the
 * ONLY structural truth (period order + count); the LLM may only reword `plan`/
 * `motivation` text and MUST NOT invent a `location` outside `allowedLocations` —
 * `generateDailyPlan` (agent-brain/planning/daily-plan.ts) already validates this and
 * falls back to the template verbatim on any invented location / bad shape / throw.
 */
export function buildDailyPlanClient(llmClient: LLMClient): DailyPlanClient | undefined {
  if (!isBrainOnline(llmClient)) return undefined;
  return {
    async personalize(params: {
      characterId: string;
      role: string | undefined | null;
      gameDay: number;
      template: { items: { period: string; plan: string; motivation: string; location?: string }[] };
      allowedLocations: string[];
    }) {
      const templateText = params.template.items
        .map((it) => `${it.period}: ${it.plan}（${it.motivation}）@ ${it.location ?? "?"}`)
        .join("\n");
      const result = await llmClient.call({
        messages: [
          {
            role: "system" as const,
            content:
              "You lightly personalise an NPC's daily schedule. Keep the SAME period order and count, and the " +
              "SAME location for each period (you may only reword `plan`/`motivation` text — do not invent a new " +
              `location). Allowed locations: ${params.allowedLocations.join(", ") || "(none declared)"}. ` +
              'Return JSON: {"items":[{"period":"morning","plan":"...","motivation":"...","location":"..."}]}.',
          },
          {
            role: "user" as const,
            content: `NPC: ${params.characterId} (role: ${params.role ?? "unknown"}), day ${params.gameDay}\nTemplate:\n${templateText}`,
          },
        ],
        schema: DailyPlanPersonalizeSchema,
        options: { taskType: DAILY_PLAN_TASK_TYPE, characterId: params.characterId, temperature: 0.6 },
      });
      return result.data;
    },
  };
}
