// server/src/agent-brain/planning/convergence.ts
//
// WX-LOC-REQ-004 (spec/025 §4) — narrows the spec/019 WX-PLAN-REQ-013 "convergence window"
// from an EVERY-DAY certainty (all foreman/mechanic/boatman/generic NPCs go to the bar every
// single evening, the market every single midday) to a per-(NPC, gameDay) probabilistic
// decision. This is what makes the town feel less like clockwork: about half the days those
// NPCs peel off to their own workplace/home instead of joining the social anchor.
//
// Pure, deterministic, zero LLM, zero wall-clock: same (characterId, gameDay, worldSeed) always
// yields the same boolean (WX-LOC-AC-004.1). bartender/vendor are NEVER passed through this gate
// (their evening/midday IS their own workplace already — spec/019's existing design choice,
// unchanged, see templates.ts callers).

import { hashString } from "./seed.js";

/** Default probability that a "convergence-eligible" NPC joins the social anchor on a given day. */
export const CONVERGENCE_PROBABILITY = 0.5;

/**
 * Deterministically decide whether `characterId` joins the day's convergence window (bar in the
 * evening / market at midday) on `gameDay`. Maps (worldSeed, characterId, gameDay) to a stable
 * pseudo-random value in [0,1) via the same FNV-1a-ish hash the rest of the planning layer uses,
 * then compares against `probability`. `probability<=0` → always false; `probability>=1` →
 * always true (edge cases handled exactly, no floating point surprises at the boundary).
 */
export function shouldConverge(
  characterId: string,
  gameDay: number,
  worldSeed: number | string,
  probability: number = CONVERGENCE_PROBABILITY,
): boolean {
  if (probability <= 0) return false;
  if (probability >= 1) return true;
  const h = hashString(`${worldSeed}|${characterId}|${gameDay}|converge`);
  const unit = h / 0xffffffff; // hashString returns a 32-bit unsigned int
  return unit < probability;
}
