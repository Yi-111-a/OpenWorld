// server/src/agent-brain/memory/reflect.ts
//
// Reflection trigger + insight wiring, ported (as a PURE function) from a16z AI Town
// (https://github.com/a16z-infra/ai-town, MIT License), file `convex/agent/memory.ts`
// `reflectOnMemories`:
//   - gate: only reflect when accumulated importance (since last reflection) exceeds the
//     REFLECTION_IMPORTANCE_THRESHOLD (WX-PLAN-REQ-008 lowered it 500 → 150; spec/016),
//   - parse the LLM's `[{insight, statementIds}]` JSON,
//   - map statementIds back to input statement indices; out-of-range ids are dropped.
//
// Convex/PixiJS are NOT ported. See docs/adr/ADR-0014-free-agent-brain.md.
// Requirement: WX-BRAIN-REQ-003. Spec: spec/014.
//
// a16z AI Town — MIT License, Copyright (c) 2023 a16z (see upstream LICENSE).

import { REFLECTION_IMPORTANCE_THRESHOLD } from "./scoring.js";

/** One input statement the agent reflects over. */
export interface ReflectionStatement {
  /** Statement text (the memory description). */
  description: string;
  /** Importance 0–9 of this statement. */
  importance: number;
}

/** A high-level insight produced by reflection. */
export interface ReflectionInsight {
  /** The inferred high-level statement. */
  insight: string;
  /**
   * Indices (into the input `statements` array) that contributed to this insight.
   * Out-of-range ids are dropped; an insight with no valid ids is discarded.
   */
  statementIds: number[];
}

/** Result of `reflect`. `reflected: false` → gate not met (no LLM call was warranted). */
export interface ReflectResult {
  reflected: boolean;
  insights: ReflectionInsight[];
}

/**
 * Whether the accumulated importance warrants reflection (gate: > REFLECTION_IMPORTANCE_THRESHOLD,
 * currently 150 per WX-PLAN-REQ-008). Pure: same statements → same answer.
 */
export function shouldReflect(statements: ReflectionStatement[]): boolean {
  const sum = statements.reduce((acc, s) => acc + (Number.isFinite(s.importance) ? s.importance : 0), 0);
  return sum > REFLECTION_IMPORTANCE_THRESHOLD;
}

/**
 * PURE reflection: given the input statements and the LLM's raw reflection output
 * (the JSON string the model returned, or already-parsed value), decide whether to
 * reflect and, if so, return validated insights.
 *
 * - If accumulated importance <= REFLECTION_IMPORTANCE_THRESHOLD → `{ reflected: false, insights: [] }`
 *   (no dependence on `rawLLMOutput`; the caller need not even call the LLM).
 * - If above the threshold → parse `rawLLMOutput` as `[{insight, statementIds}]`; keep only
 *   insights whose text is a non-empty string and that reference ≥1 in-range
 *   statement index. Out-of-range statementIds are filtered out.
 *
 * Never throws: malformed LLM output degrades to `{ reflected: true, insights: [] }`.
 * `rawLLMOutput` defaults to `[]` so the pure gate can be tested without an LLM.
 */
export function reflect(
  statements: ReflectionStatement[],
  rawLLMOutput: unknown = [],
): ReflectResult {
  if (!shouldReflect(statements)) {
    return { reflected: false, insights: [] };
  }

  const parsed = coerceInsightArray(rawLLMOutput);
  const n = statements.length;
  const insights: ReflectionInsight[] = [];

  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const insightText = typeof rec.insight === "string" ? rec.insight.trim() : "";
    if (insightText.length === 0) continue;

    const rawIds = Array.isArray(rec.statementIds) ? rec.statementIds : [];
    const validIds: number[] = [];
    for (const id of rawIds) {
      const idx = typeof id === "number" ? id : Number(id);
      if (Number.isInteger(idx) && idx >= 0 && idx < n && !validIds.includes(idx)) {
        validIds.push(idx);
      }
    }
    if (validIds.length === 0) continue;

    insights.push({ insight: insightText, statementIds: validIds });
  }

  return { reflected: true, insights };
}

/** Accept either a JSON string or an already-parsed array; never throw. */
function coerceInsightArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}
