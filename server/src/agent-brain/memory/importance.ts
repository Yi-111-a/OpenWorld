// server/src/agent-brain/memory/importance.ts
//
// Importance scoring entrypoint (WX-BRAIN-REQ-003). Builds AI Town's verbatim
// importance prompt, asks the LLM for a 0–9 poignancy score, and parses it with
// AI Town's fallback (NaN → default 5). Offline / no key → deterministic default.
//
// The LLM is injected as a raw text-completion function so CI runs with no key
// never hit the network; a missing/failed completion degrades to the default 5
// (never throws). LLM output is ONLY a score suggestion — it never writes
// authoritative state (WX-SEC-REQ-001).
//
// Ported design from a16z AI Town `calculateImportance` (MIT). Spec: spec/014.

import { importancePrompt } from "./prompts.js";
import { IMPORTANCE_DEFAULT, parseImportance } from "./scoring.js";

/** A raw text completion (returns the model's text, or null when unavailable). */
export type TextCompleter = (prompt: string) => Promise<string | null>;

/**
 * Score a memory's importance on 0–9.
 * - `completer` present and succeeds → parse its output (NaN → 5).
 * - `completer` absent / returns null / throws → deterministic default 5.
 * Never throws.
 */
export async function scoreImportance(
  description: string,
  completer?: TextCompleter,
): Promise<number> {
  if (!completer) return IMPORTANCE_DEFAULT;
  try {
    const raw = await completer(importancePrompt(description));
    if (raw == null) return IMPORTANCE_DEFAULT;
    return parseImportance(raw);
  } catch {
    return IMPORTANCE_DEFAULT;
  }
}
