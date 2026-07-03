// server/src/agent-brain/planning/survival-constants.ts
//
// WX-PLAN-REQ-007 — survival-pressure thresholds (ZERO LLM). Centralised here so the
// designer can tune them without touching planner logic. Changing a value here changes
// behaviour (asserted by the survival tests).
//
// Spec: spec/016. These are pure numeric knobs read by the deterministic planner when it
// rewrites a template against the acting NPC's wallet / stamina state.

/** Below this gold the planner inserts / front-loads a WORK block into the day. */
export const LOW_GOLD_THRESHOLD = 20;

/** Below this stamina (0–100) the planner rewrites the EVENING segment to REST at home. */
export const LOW_STAMINA_THRESHOLD = 30;
