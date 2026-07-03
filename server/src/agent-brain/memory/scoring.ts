// server/src/agent-brain/memory/scoring.ts
//
// Memory scoring math ported VERBATIM (as pure functions) from a16z AI Town
// (https://github.com/a16z-infra/ai-town, MIT License), file `convex/agent/memory.ts`:
//   - `calculateImportance` parse + fallback (default 5 on NaN).
//   - `rankAndTouchMemories`: recency = 0.99 ** floor(hoursSince), then min-max
//     normalize each of {relevance, importance, recency} to [0,1] over the batch,
//     equal-weight sum, sort desc, take topK.
//
// Convex/PixiJS are NOT ported. See docs/adr/ADR-0014-free-agent-brain.md.
// Requirement: WX-BRAIN-REQ-003. Spec: spec/014.
//
// a16z AI Town — MIT License, Copyright (c) 2023 a16z (see upstream LICENSE).

/** Default importance when the LLM output cannot be parsed to a number (AI Town). */
export const IMPORTANCE_DEFAULT = 5;

/**
 * Minimum accumulated importance (since last reflection) before reflecting.
 * WX-PLAN-REQ-008 (spec/016): lowered from AI Town's 500 to the Stanford Generative
 * Agents value 150 (docs/living-town-plan.md §6) so reflection triggers after a realistic
 * accumulation instead of almost never. Reflection remains gated (offline → pure gate, no
 * writes), so the baseline stays unchanged.
 */
export const REFLECTION_IMPORTANCE_THRESHOLD = 150;

/** Vector retrieval overfetch factor before ranking (AI Town MEMORY_OVERFETCH). */
export const MEMORY_OVERFETCH = 10;

/**
 * Parse an LLM importance response into a 0–9 score.
 * VERBATIM behaviour from AI Town `calculateImportance`:
 *   - regex-extract the first run of digits,
 *   - if the result is NaN (nothing parseable / non-numeric input), default to 5.
 * Non-throwing: any input degrades to the default rather than crashing.
 */
export function parseImportance(raw: unknown): number {
  const text = raw == null ? "" : String(raw);
  const match = text.match(/\d+/);
  const n = match ? parseFloat(match[0]) : NaN;
  return Number.isNaN(n) ? IMPORTANCE_DEFAULT : n;
}

/** A candidate memory for ranking. `relevance` is the raw vector-similarity score. */
export interface RankableMemory {
  /** Stable memory id (opaque to the ranker). */
  id: string;
  /** Raw vector similarity / relevance score for the query (higher = closer). */
  relevance: number;
  /** Importance 0–9. */
  importance: number;
  /** Absolute real-time (ms) the memory was last accessed. */
  lastAccessMs: number;
}

export interface RankedMemory {
  id: string;
  /** Combined equal-weight normalized score in [0,3]. */
  overallScore: number;
}

/** Min-max normalize a list of numbers to [0,1]. Constant input → all 0 (AI Town). */
function normalize(values: number[]): number[] {
  if (values.length === 0) return [];
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const range = max - min;
  if (range === 0) return values.map(() => 0);
  return values.map((v) => (v - min) / range);
}

/**
 * Rank memories by AI Town's pure scoring math.
 * `nowMs` is the absolute real-time used for recency (injected → deterministic).
 * Returns the topK ids with their combined scores, descending.
 *
 * recency  = 0.99 ** floor(hoursSince(lastAccess))
 * overall  = normalize(relevance) + normalize(importance) + normalize(recency)   (equal weight)
 */
export function rankMemories(
  candidates: RankableMemory[],
  nowMs: number,
  topK: number,
): RankedMemory[] {
  if (candidates.length === 0) return [];

  const recencyRaw = candidates.map((m) => {
    const hoursSince = Math.floor((nowMs - m.lastAccessMs) / (60 * 60 * 1000));
    // Guard against future-dated lastAccess (negative hours) → treat as 0 hours (recency 1).
    const hours = hoursSince > 0 ? hoursSince : 0;
    return Math.pow(0.99, hours);
  });

  const normRelevance = normalize(candidates.map((m) => m.relevance));
  const normImportance = normalize(candidates.map((m) => m.importance));
  const normRecency = normalize(recencyRaw);

  const scored: RankedMemory[] = candidates.map((m, i) => ({
    id: m.id,
    overallScore: normRelevance[i] + normImportance[i] + normRecency[i],
  }));

  // Stable descending sort (ties broken by original order for determinism).
  scored.sort((a, b) => {
    if (b.overallScore !== a.overallScore) return b.overallScore - a.overallScore;
    return 0;
  });

  return scored.slice(0, Math.max(0, topK));
}
