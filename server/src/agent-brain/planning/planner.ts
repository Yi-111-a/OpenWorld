// server/src/agent-brain/planning/planner.ts
//
// WX-PLAN-REQ-001/002/004/007 — the DETERMINISTIC planner core (offline, zero LLM).
//
// Given a role, a seed, a PlaceResolver (world binding), and an optional SurvivalSnapshot,
// it produces a resolved DailyPlan (persisted shape) PLUS the resolved per-segment place +
// metadata used by plan-follow movement. Also provides:
//   - applySurvival(): rule rewrite for low gold (insert/front-load work) / low stamina
//     (evening → rest at home). ZERO LLM (WX-PLAN-REQ-007).
//   - replanFuture(): only re-arrange segments AFTER the current period, current & past
//     segments unchanged (WX-PLAN-REQ-004, mirrors GA generate_new_decomp_schedule truncation).
//   - repairUnreachable(): rule-only fix for an unreachable place (never escalates to LLM).
//
// Pure w.r.t. inputs (seed + injected resolver). Never throws. Spec: spec/016.

import type { DailyPlan } from "../../types/character.js";
import {
  PERIODS,
  type ActivityTag,
  type DailyTemplate,
  type MoodSnapshot,
  type Period,
  type PlaceKind,
  type PlaceResolver,
  type PlanItem,
  type ResolvedPlace,
  type SurvivalSnapshot,
  type TemplateItem,
} from "./types.js";
import {
  buildDailyTemplate,
  applyConvergenceNarrowing,
  applyAwayFromHomeOverride,
} from "./templates.js";
import { shouldPursueGoalToday, applyGoalErrandOverride, type PersonalGoal } from "./goal-errand.js";
import { periodIndex } from "./period.js";
import { LOW_GOLD_THRESHOLD, LOW_STAMINA_THRESHOLD } from "./survival-constants.js";
import { mulberry32 } from "./seed.js";

/** A fully resolved plan segment: persisted PlanItem + the resolved place + metadata. */
export interface ResolvedSegment {
  period: Period;
  plan: string;
  motivation: string;
  activityTag: ActivityTag;
  placeKind: PlaceKind;
  wander: boolean;
  place: ResolvedPlace | null;
}

/** The planner's full output: what to persist + what plan-follow needs. */
export interface PlanResult {
  /** The DailyPlan we serialize into character_states.daily_plan. */
  plan: DailyPlan;
  /** Per-period resolved segments (drives plan-follow movement). */
  segments: ResolvedSegment[];
  /** The role bucket the template came from (debug / tests). */
  roleBucket: string;
}

/** Resolve one template item's place; degrade to null when the world can't resolve it. */
function resolvePlace(resolver: PlaceResolver, item: TemplateItem, seed: number): ResolvedPlace | null {
  try {
    return resolver.resolve(item.placeKind, seed);
  } catch {
    // Resolver contract is non-throwing; guard anyway → segment becomes location-scoped null.
    return null;
  }
}

/** Turn a template + resolver into resolved segments (seed-stable per period). */
function resolveSegments(
  template: DailyTemplate,
  resolver: PlaceResolver,
  seed: number,
): ResolvedSegment[] {
  return template.items.map((it, idx) => {
    // Per-segment seed keeps each period's wander destination independent yet reproducible.
    const segSeed = (seed + idx * 2654435761) >>> 0;
    return {
      period: it.period,
      plan: it.plan,
      motivation: it.motivation,
      activityTag: it.activityTag,
      placeKind: it.placeKind,
      wander: it.wander,
      place: resolvePlace(resolver, it, segSeed),
    };
  });
}

/** Serialize resolved segments into the persisted DailyPlan shape. */
function toDailyPlan(characterId: string, gameDay: number, segments: ResolvedSegment[]): DailyPlan {
  const items: PlanItem[] = segments.map((s) => ({
    period: s.period,
    plan: s.plan,
    motivation: s.motivation,
    location: s.place?.location,
  }));
  return { characterId, gameDay, items };
}

/**
 * WX-PLAN-REQ-007 — survival-pressure rewrite (ZERO LLM). Mutates a COPY of segments:
 *  - gold < LOW_GOLD_THRESHOLD → ensure the afternoon "socialize/wander" segment becomes a
 *    WORK block (front-loads earning; never REMOVES an existing work segment). Idempotent.
 *  - stamina < LOW_STAMINA_THRESHOLD → evening segment → REST at home.
 * Returns a new array; input untouched.
 *
 * WX-PLAN-REQ-016 (spec/016) — a segment already carrying `activityTag: "goal"` (the personal-
 * goal errand, applyGoalErrandOverride) is likewise never overwritten here, same as the existing
 * `work`/`open_shop` exclusion: it is already a meaningful, deliberately-chosen activity, and
 * low gold is exactly the common case for an NPC (WX-PLAN-AC-016.4 must not silently regress to
 * 0% observed "goal" segments whenever an NPC happens to be poor).
 */
export function applySurvival(
  segments: ResolvedSegment[],
  survival: SurvivalSnapshot | null,
  resolver: PlaceResolver,
  seed: number,
): ResolvedSegment[] {
  if (!survival) return segments.map((s) => ({ ...s }));
  const out = segments.map((s) => ({ ...s }));

  if (survival.gold < LOW_GOLD_THRESHOLD) {
    // Convert the afternoon mingling block into extra work, if it isn't already work (or a
    // personal-goal errand, WX-PLAN-REQ-016).
    const aft = out.find((s) => s.period === "afternoon");
    if (
      aft &&
      aft.activityTag !== "work" &&
      aft.activityTag !== "open_shop" &&
      aft.activityTag !== "goal"
    ) {
      aft.activityTag = "work";
      aft.placeKind = "work";
      aft.wander = false;
      aft.plan = "加班干活、多挣点钱";
      aft.motivation = "手头紧，得多做些活计";
      aft.place = resolvePlace(resolver, { ...aft, placeKind: "work" } as TemplateItem, (seed + 97) >>> 0);
    }
  }

  if (survival.stamina < LOW_STAMINA_THRESHOLD) {
    const eve = out.find((s) => s.period === "evening");
    if (eve && eve.activityTag !== "rest") {
      eve.activityTag = "rest";
      eve.placeKind = "home";
      eve.wander = false;
      eve.plan = "太累了，早点回去歇着";
      eve.motivation = "体力透支，需要休息";
      eve.place = resolvePlace(resolver, { ...eve, placeKind: "home" } as TemplateItem, (seed + 131) >>> 0);
    }
  }

  return out;
}

/**
 * WX-MOOD-REQ-002（spec/031 §4，中度阈值）—— mood-pressure rewrite (ZERO LLM). Mirrors
 * `applySurvival` exactly: mutates a COPY of segments, mood.value < mood.thresholds.major →
 * rewrite the evening "socialize/wander" segment into a self-isolating block ("不想搭理人，
 * 自己一个人待着"). NEVER overwrites a segment already tagged `work`/`open_shop`/`goal` — same
 * exclusion rule as `applySurvival` (those are already meaningful, deliberately-chosen
 * activities). Returns a new array; input untouched.
 *
 * Picked the EVENING segment (rather than afternoon) so this doesn't fight `applySurvival`'s
 * own evening rest-rewrite for low-stamina NPCs when both pressures are active simultaneously —
 * `applySurvival` is always applied first in `buildPlan` (see call order below), so by the time
 * `applyMoodOverride` runs, an already-rest-tagged evening segment is naturally left alone by
 * this function too (its own activityTag is not `work`/`open_shop`/`goal`, so a rest-tagged
 * evening WOULD normally be overwritten — but self-isolating and resting-alone read as
 * compatible outcomes either way, and both are "stay home instead of socialising", so no
 * separate exclusion for `rest` was added; this is a deliberate minimal-diff choice, not an
 * oversight).
 */
export function applyMoodOverride(
  segments: ResolvedSegment[],
  mood: MoodSnapshot | null | undefined,
  resolver: PlaceResolver,
  seed: number,
): ResolvedSegment[] {
  if (!mood) return segments.map((s) => ({ ...s }));
  const out = segments.map((s) => ({ ...s }));

  if (mood.value < mood.thresholds.major) {
    const eve = out.find((s) => s.period === "evening");
    if (
      eve &&
      eve.activityTag !== "work" &&
      eve.activityTag !== "open_shop" &&
      eve.activityTag !== "goal"
    ) {
      eve.activityTag = "socialize";
      eve.placeKind = "home";
      eve.wander = false;
      eve.plan = "不想搭理人，自己一个人待着";
      eve.motivation = "心情低落，不想见人";
      eve.place = resolvePlace(resolver, { ...eve, placeKind: "home" } as TemplateItem, (seed + 167) >>> 0);
    }
  }

  return out;
}

/**
 * Build the full plan for an NPC's day (offline template path). This is the deterministic
 * core; the online personalisation wrapper lives in daily-plan.ts.
 */
export function buildPlan(params: {
  characterId: string;
  role: string | undefined | null;
  gameDay: number;
  seed: number;
  resolver: PlaceResolver;
  survival?: SurvivalSnapshot | null;
  /**
   * WX-LOC-REQ-004 (spec/025 §4) — stable per-world seed used ONLY for the convergence-window
   * probability decision (kept separate from the per-day `seed` so narrowing the window doesn't
   * couple to wander-destination reproducibility). Omit → defaults to `seed` (harmless: still
   * deterministic, just shares entropy with the rest of the day's resolution — acceptable for
   * callers that don't care to keep them independent, e.g. direct unit tests).
   */
  worldSeed?: number | string;
  /**
   * WX-LOC-REQ-007 (spec/025 §7) — set true when this plan is being built while the NPC is OFF
   * its own home map (evening convergence travel). Applies applyAwayFromHomeOverride (evening →
   * public/socialize) AFTER the convergence narrowing, so a traveller socialises at the
   * destination's public anchor instead of "working" at whatever building semantic-matches its
   * occupation on the wrong map. Omit/false → behaviour unchanged.
   */
  awayFromHome?: boolean;
  /**
   * WX-PLAN-REQ-016 (spec/016) — the NPC's structured personal goal (CharacterProfile.
   * personalGoal), when present. Omit/null/undefined → this NPC is entirely unaffected by the
   * goal-errand override (byte-identical plan, WX-PLAN-AC-016.3).
   */
  personalGoal?: PersonalGoal | null;
  /**
   * WX-MOOD-REQ-002 (spec/031 §4) — the NPC's mood snapshot, when present. Threaded the same
   * way `survival` is: omit/null/undefined → this NPC is entirely unaffected by the mood
   * override (byte-identical plan, WX-MOOD-AC-002f).
   */
  mood?: MoodSnapshot | null;
}): PlanResult {
  const { characterId, role, gameDay, seed, resolver, survival, mood } = params;
  const worldSeed = params.worldSeed ?? seed;
  const rawTemplate = buildDailyTemplate(role, seed);
  let template = applyConvergenceNarrowing(rawTemplate, characterId, gameDay, worldSeed);
  if (params.awayFromHome) template = applyAwayFromHomeOverride(template);
  if (params.personalGoal && shouldPursueGoalToday(characterId, gameDay, worldSeed)) {
    template = applyGoalErrandOverride(template, params.personalGoal);
  }
  let segments = resolveSegments(template, resolver, seed);
  segments = applySurvival(segments, survival ?? null, resolver, seed);
  segments = applyMoodOverride(segments, mood ?? null, resolver, seed);
  return {
    plan: toDailyPlan(characterId, gameDay, segments),
    segments,
    roleBucket: template.roleBucket,
  };
}

/**
 * WX-PLAN-REQ-004 — re-plan ONLY the segments after `currentPeriod`. Past + current segments
 * are byte-identical; later segments are re-resolved (seed-stable) so an interruption can shift
 * later plans without rewriting history. Rule-based (no LLM). Returns a new PlanResult.
 *
 * The "re-arrange" here is deterministic: later segments keep their period/tag but their place
 * is re-resolved with a bumped seed (models "picks a fresh spot / order after being disturbed"),
 * which is enough to satisfy AC-004.1 (past/current unchanged) and stay reproducible.
 */
export function replanFuture(
  prior: PlanResult,
  currentPeriod: Period,
  resolver: PlaceResolver,
  seed: number,
): PlanResult {
  const curIdx = periodIndex(currentPeriod);
  const segments = prior.segments.map((s, idx) => {
    if (periodIndex(s.period) <= curIdx) return { ...s }; // past + current unchanged
    // Future segment: re-resolve its place with a disturbance-bumped seed.
    const segSeed = (seed + idx * 40503 + 777) >>> 0;
    return { ...s, place: resolvePlace(resolver, s as unknown as TemplateItem, segSeed) };
  });
  const gameDay = prior.plan.gameDay;
  const characterId = prior.plan.characterId;
  return { plan: toDailyPlan(characterId, gameDay, segments), segments, roleBucket: prior.roleBucket };
}

/**
 * WX-PLAN-REQ-004 — rule-only repair for an unreachable segment place. Given a predicate that
 * says whether a ResolvedPlace is reachable, and a function that finds the nearest reachable
 * place for a kind, rewrite ONLY the offending segments. NEVER escalates to an LLM. Non-throwing.
 */
export function repairUnreachable(
  result: PlanResult,
  isReachable: (place: ResolvedPlace) => boolean,
  nearestReachable: (kind: PlaceKind, seed: number) => ResolvedPlace | null,
  seed: number,
): PlanResult {
  const segments = result.segments.map((s, idx) => {
    if (!s.place) return { ...s };
    if (isReachable(s.place)) return { ...s };
    const fixed = nearestReachable(s.placeKind, (seed + idx * 2246822519) >>> 0);
    return { ...s, place: fixed ?? s.place };
  });
  return {
    plan: toDailyPlan(result.plan.characterId, result.plan.gameDay, segments),
    segments,
    roleBucket: result.roleBucket,
  };
}

/** The ordered periods (re-export for callers that drive plan-follow by tick). */
export { PERIODS };
