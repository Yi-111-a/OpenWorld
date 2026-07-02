// server/src/agent-brain/decision/prompt.ts
//
// Free-action decision prompt for the online (real-LLM) path.
//
// Design provenance: a16z AI Town (https://github.com/a16z-infra/ai-town), MIT License.
// AI Town's own free-action decision (`convex/aiTown/agentOperations.ts::agentDoSomething`)
// is DETERMINISTIC (wander vs. activity vs. invite by randomness + cooldowns) and the
// source explicitly flags `// TODO: have LLM choose the activity & emoji` — i.e. there is
// no verbatim LLM prompt for this exact decision upstream. This module realises that TODO
// as a small, faithful LLM prompt over the SAME choice space (wander to a coordinate /
// invite a nearby character / idle), so the online path can propose an intent while the
// offline path stays on the pure seeded fallback. See ADR-0014 / spec/014.
//
// The LLM output is ONLY a proposal (an AgentIntent candidate). It NEVER writes state;
// the bridge validates it and routes it through WorldX's commands+rules+events, and any
// unparseable proposal degrades to the deterministic idle fallback (WX-SEC-REQ-001).

import { z } from "zod";
import type { Message } from "../../llm/prompt-builder.js";
import type { DecisionInput } from "./types.js";
import { findConversationCandidate, isInBounds } from "./fallback.js";

/**
 * Permissive schema the LLM must fill. Restricted to the three free-action kinds
 * (move_to coord / start_conversation / idle) the agent may autonomously choose.
 * It is intentionally looser than AgentIntentSchema (e.g. accepts float coords) so
 * a near-miss still parses here; `intentFromLLM` then normalises + revalidates
 * against the strict shared contract before anything downstream sees it.
 */
export const DecisionLLMSchema = z.object({
  kind: z.enum(["move_to", "start_conversation", "idle"]),
  // move_to
  x: z.number().optional(),
  y: z.number().optional(),
  // start_conversation
  targetId: z.string().optional(),
  // idle
  reason: z.string().optional(),
});

export type DecisionLLMOutput = z.infer<typeof DecisionLLMSchema>;

/** Task type used for the brain's decision LLM call (distinct from reactive_decision). */
export const BRAIN_DECISION_TASK_TYPE = "brain_decision";

/**
 * Build the messages for the online decision. Presents the agent its position, the
 * map interior bounds, and the eligible (same-map, non-controlled, non-cooldown) peers,
 * then asks for one of the three free actions as strict JSON.
 */
export function buildDecisionMessages(input: DecisionInput): Message[] {
  const nearest = findConversationCandidate(input);
  const peerLines = input.peers
    .filter((p) => p.characterId !== input.selfId && !p.controlled)
    .map(
      (p) =>
        ` - ${p.characterId} at (${p.x}, ${p.y})` +
        (p.characterId === nearest?.characterId ? " [nearest eligible]" : ""),
    );
  const interior = `x in [1, ${input.bounds.width - 2}], y in [1, ${input.bounds.height - 2}]`;

  const system = [
    "You are an autonomous character deciding your next free action in a living town.",
    "Choose EXACTLY ONE of:",
    '  1. Wander: move to a walkable coordinate. Respond {"kind":"move_to","x":<int>,"y":<int>}.',
    '  2. Socialize: start a conversation with a nearby character. Respond {"kind":"start_conversation","targetId":"<characterId>"}.',
    '  3. Idle: stand still this beat. Respond {"kind":"idle","reason":"<short reason>"}.',
    `Coordinates MUST be integers inside the map interior: ${interior}.`,
    "You may only start_conversation with a listed eligible character.",
    "Respond with ONLY the JSON object, no extra text.",
  ].join("\n");

  const user = [
    `You are character ${input.selfId} at (${input.selfX}, ${input.selfY}).`,
    peerLines.length > 0
      ? `Eligible characters nearby:\n${peerLines.join("\n")}`
      : "No eligible characters are nearby.",
    "What do you do?",
  ].join("\n");

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

/**
 * Normalise a permissive LLM output into a strict AgentIntent-shaped object.
 * Returns a plain object to hand to parseAgentIntent (the single source of truth for
 * validity). Illegal proposals (out-of-bounds coord, non-eligible / controlled / self
 * target, missing fields) are rejected by returning null so the caller falls back to idle.
 */
export function intentFromLLM(
  out: DecisionLLMOutput,
  input: DecisionInput,
): unknown | null {
  switch (out.kind) {
    case "move_to": {
      if (out.x === undefined || out.y === undefined) return null;
      const x = Math.round(out.x);
      const y = Math.round(out.y);
      if (!isInBounds(x, y, input.bounds)) return null;
      return { kind: "move_to", target: { x, y } };
    }
    case "start_conversation": {
      const targetId = out.targetId;
      if (!targetId || targetId === input.selfId) return null;
      const peer = input.peers.find((p) => p.characterId === targetId);
      // Must be a real, same-map, non-controlled peer.
      if (!peer || peer.controlled) return null;
      return { kind: "start_conversation", targetId };
    }
    case "idle":
      return {
        kind: "idle",
        reason: out.reason && out.reason.length > 0 ? out.reason : "chose to idle",
      };
    default:
      return null;
  }
}
