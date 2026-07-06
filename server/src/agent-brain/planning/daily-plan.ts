// server/src/agent-brain/planning/daily-plan.ts
//
// WX-PLAN-REQ-002 — daily plan generation with OPTIONAL online personalisation.
//
// Offline (no client): plan = the deterministic template plan (planner.buildPlan).
// Online (injected DailyPlanClient, env-gated by the caller): template + EXACTLY ONE
// `daily_plan` LLM call whose output may ONLY reorder segments / reword each `plan` text.
// The LLM may NOT invent locations: any personalised item whose `location` is not in the
// template's resolved location set, or any structurally invalid output, causes a FULL
// fallback to the template plan (WX-SEC-REQ-001 — LLM never adds authoritative places).
//
// The client interface mirrors step.ts's ReflectionClient: presence gates the online path;
// the LLM provider internals are untouched (a new free-string taskType "daily_plan" is used).
// Never throws. Spec: spec/016.

import type { DailyPlan, PlanItem } from "../../types/character.js";
import type { PlaceResolver, SurvivalSnapshot, MoodSnapshot } from "./types.js";
import { buildPlan, type PlanResult } from "./planner.js";
import type { PersonalGoal } from "./goal-errand.js";

/** The taskType logged/counted for daily-plan personalisation calls. */
export const DAILY_PLAN_TASK_TYPE = "daily_plan";

/**
 * Optional online personalisation client (WX-PLAN-REQ-002). PRESENCE gates the online path.
 * Returns either the personalised items or a raw value; we validate before trusting it.
 * MUST NOT throw (a throw → template fallback).
 */
export interface DailyPlanClient {
  personalize(params: {
    characterId: string;
    role: string | undefined | null;
    gameDay: number;
    /** The deterministic template plan the model may only reword/reorder. */
    template: DailyPlan;
    /** The closed set of allowed location ids (the model may not invent others). */
    allowedLocations: string[];
  }): Promise<unknown> | unknown;
}

/** Extract the allowed location id set from a resolved plan (non-null locations). */
function allowedLocationsOf(result: PlanResult): string[] {
  const set = new Set<string>();
  for (const s of result.segments) {
    if (s.place?.location) set.add(s.place.location);
  }
  return [...set];
}

/**
 * Validate a personalised item array against the template. Requirements:
 *  - array of exactly the same 5 periods (as a set), one item each,
 *  - each item.location (when present) ∈ allowedLocations,
 *  - plan text is a non-empty string.
 * On any violation → null (caller falls back to template). Pure, non-throwing.
 */
function validatePersonalized(
  raw: unknown,
  template: DailyPlan,
  allowedLocations: string[],
): PlanItem[] | null {
  if (!Array.isArray(raw)) return null;
  if (raw.length !== template.items.length) return null;

  const allowed = new Set(allowedLocations);
  const wantPeriods = new Set(template.items.map((i) => i.period));
  const seen = new Set<string>();
  const out: PlanItem[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== "object") return null;
    const e = entry as Record<string, unknown>;
    const period = e.period;
    if (typeof period !== "string" || !wantPeriods.has(period as PlanItem["period"])) return null;
    if (seen.has(period)) return null;
    seen.add(period);

    const plan = e.plan;
    if (typeof plan !== "string" || plan.trim().length === 0) return null;

    // Location: optional, but if present it MUST be an allowed one (no invention).
    let location: string | undefined;
    if (e.location !== undefined && e.location !== null) {
      if (typeof e.location !== "string" || !allowed.has(e.location)) return null;
      location = e.location;
    } else {
      // Fall back to the template's location for this period (keeps a resolvable target).
      location = template.items.find((i) => i.period === period)?.location;
    }

    const motivation =
      typeof e.motivation === "string" && e.motivation.trim().length > 0
        ? e.motivation
        : (template.items.find((i) => i.period === period)?.motivation ?? "");

    out.push({ period: period as PlanItem["period"], plan, motivation, location });
  }

  if (seen.size !== wantPeriods.size) return null;
  // Re-order to canonical period order for stable persistence.
  const order = template.items.map((i) => i.period);
  out.sort((a, b) => order.indexOf(a.period) - order.indexOf(b.period));
  return out;
}

/**
 * Generate an NPC's daily plan. Offline path is the template (deterministic). Online path
 * personalises via ONE `daily_plan` call, validated + fallback-safe.
 *
 * @returns the PlanResult (template segments preserved for plan-follow) and the FINAL plan
 *          to persist (personalised items merged onto the resolved segments when valid).
 */
export async function generateDailyPlan(params: {
  characterId: string;
  role: string | undefined | null;
  gameDay: number;
  seed: number;
  resolver: PlaceResolver;
  survival?: SurvivalSnapshot | null;
  /** Omit → offline template only. Present → one personalisation call (env-gated by caller). */
  client?: DailyPlanClient;
  /** WX-LOC-REQ-004 (spec/025 §4) — see planner.buildPlan's worldSeed param. Omit → uses `seed`. */
  worldSeed?: number | string;
  /** WX-LOC-REQ-007 (spec/025 §7) — see planner.buildPlan's awayFromHome param. Omit → false. */
  awayFromHome?: boolean;
  /** WX-PLAN-REQ-016 (spec/016) — see planner.buildPlan's personalGoal param. Omit → unaffected. */
  personalGoal?: PersonalGoal | null;
  /** WX-MOOD-REQ-002 (spec/031 §4) — see planner.buildPlan's mood param. Omit → unaffected. */
  mood?: MoodSnapshot | null;
}): Promise<{ result: PlanResult; plan: DailyPlan }> {
  const base = buildPlan({
    characterId: params.characterId,
    role: params.role,
    gameDay: params.gameDay,
    seed: params.seed,
    resolver: params.resolver,
    survival: params.survival ?? null,
    worldSeed: params.worldSeed,
    awayFromHome: params.awayFromHome,
    personalGoal: params.personalGoal,
    mood: params.mood ?? null,
  });

  if (!params.client) {
    return { result: base, plan: base.plan };
  }

  const allowedLocations = allowedLocationsOf(base);
  let raw: unknown;
  try {
    raw = await params.client.personalize({
      characterId: params.characterId,
      role: params.role,
      gameDay: params.gameDay,
      template: base.plan,
      allowedLocations,
    });
  } catch {
    // Online failure → deterministic template (never throws, WX-PLAN-AC-002.4).
    return { result: base, plan: base.plan };
  }

  const validated = validatePersonalized(raw, base.plan, allowedLocations);
  if (!validated) {
    return { result: base, plan: base.plan };
  }

  // Merge personalised text/order onto the persisted plan; segments (for movement) keep the
  // template's resolved places (the model may not move places, only reword/reorder).
  const personalisedPlan: DailyPlan = {
    characterId: params.characterId,
    gameDay: params.gameDay,
    items: validated,
  };
  return { result: base, plan: personalisedPlan };
}

export { validatePersonalized as __validatePersonalizedForTests };
