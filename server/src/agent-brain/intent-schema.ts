// server/src/agent-brain/intent-schema.ts
//
// AgentIntent — the SINGLE shared contract between the free-agent "brain"
// (decision / conversation modules) and the intent→command "bridge" layer.
//
// The brain NEVER writes authoritative state. It emits an AgentIntent; the
// bridge validates it and routes it through WorldX's EXISTING commands / rules /
// single-transaction + domain events (WX-SEC-REQ-001). An illegal or unroutable
// intent is a no-op (no state change, no event, no throw).
//
// Design provenance: the free-agent behaviour model (free wander, self-initiated
// multi-turn conversation, importance-scored embedding memory, reflection) is
// adapted from a16z AI Town (https://github.com/a16z-infra/ai-town), MIT License.
// Only the *design* (prompts / lifecycle timing / scoring math) is ported; the
// Convex engine / PixiJS front-end are NOT. See docs/adr/ADR-0014-free-agent-brain.md.
//
// Requirement: WX-BRAIN-REQ-004 (intent→command bridge). Spec: spec/014.
// This file is owned by SA-3 and is STABLE for Wave 2 — do not fork its shape.

import { z } from "zod";

/**
 * move_to target — either an absolute pixel/grid coordinate {x,y}, OR a
 * character reference {characterId} the bridge resolves to that character's
 * current position at execution time. Exactly one form per intent.
 */
export const MoveTargetSchema = z.union([
  z.object({
    x: z.number().int(),
    y: z.number().int(),
  }),
  z.object({
    characterId: z.string().min(1),
  }),
]);

export type MoveTarget = z.infer<typeof MoveTargetSchema>;

/**
 * AgentIntent — the closed set of intents the brain may emit.
 * Discriminated on `kind`. Adding a new kind is a contract change (bump spec/ADR).
 */
export const AgentIntentSchema = z.discriminatedUnion("kind", [
  // Free movement: walk toward a coordinate or toward another character.
  z.object({
    kind: z.literal("move_to"),
    target: MoveTargetSchema,
  }),

  // Begin a conversation with another character (invite → walk-up → participate).
  z.object({
    kind: z.literal("start_conversation"),
    targetId: z.string().min(1),
  }),

  // WX-PLAN-REQ-015 (spec/023) — cross-map travel via the existing portal mechanism (mirrors
  // POST /api/travel's resolveTravel, called directly as a trusted sim-layer request). Emitted
  // ONLY by planning-step.ts's evening-convergence cross-map decision (pickCrossMapEveningTarget);
  // never produced by decide()/the LLM directly (WX-SEC-REQ-001 — no LLM-authored map jumps).
  z.object({
    kind: z.literal("travel_to_map"),
    toMapId: z.string().min(1),
  }),

  // Speak the next line while a conversation is in progress.
  z.object({
    kind: z.literal("say"),
    content: z.string().min(1),
  }),

  // Politely end the current conversation (triggers double-sided memory write).
  z.object({
    kind: z.literal("leave_conversation"),
  }),

  // Use an item from the agent's own inventory (food/drink/medicine → needs).
  z.object({
    kind: z.literal("use_item"),
    itemName: z.string().min(1),
    // Optional item-kind discriminator; bridge resolves against inventory when omitted.
    itemKind: z.string().min(1).optional(),
  }),

  // Buy a good from a same-map vendor NPC (routes through resolveBuy + reputation).
  z.object({
    kind: z.literal("buy"),
    npcId: z.string().min(1),
    goodId: z.string().min(1),
    // Optional quantity; bridge defaults to 1 when omitted.
    qty: z.number().int().positive().optional(),
  }),

  // Accept an offered quest (routes through acceptQuest service).
  z.object({
    kind: z.literal("accept_quest"),
    questId: z.string().min(1),
  }),

  // Complete an accepted quest (routes through completeQuest service).
  z.object({
    kind: z.literal("complete_quest"),
    questId: z.string().min(1),
  }),

  // Deliberate no-op: the agent chose to stand still / do nothing this decision.
  // Offline deterministic fallback ALWAYS yields idle so the baseline stays byte-stable.
  z.object({
    kind: z.literal("idle"),
    reason: z.string().min(1),
  }),
]);

/** The inferred TypeScript type shared by decision / conversation / bridge. */
export type AgentIntent = z.infer<typeof AgentIntentSchema>;

/** Literal union of all intent kinds, for exhaustive switch handling in the bridge. */
export type AgentIntentKind = AgentIntent["kind"];

/**
 * Safe-parse helper: returns a validated AgentIntent or null (never throws).
 * The bridge uses this so a malformed brain output degrades to a no-op instead
 * of crashing the tick (WX-BRAIN-REQ-004 / WX-SEC-REQ-001).
 */
export function parseAgentIntent(raw: unknown): AgentIntent | null {
  const result = AgentIntentSchema.safeParse(raw);
  return result.success ? result.data : null;
}
