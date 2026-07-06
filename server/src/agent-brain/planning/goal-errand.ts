// server/src/agent-brain/planning/goal-errand.ts
//
// WX-PLAN-REQ-016 (spec/016 §"个人目标驱动的「奔忙」日程段") — every few days, an NPC with a
// personal goal (CharacterProfile.personalGoal, WX-STORY-REQ-004 / WX-QUEST-REQ-012) "runs an
// errand" for it instead of its usual idle-mingling segment. Not every day — that would make the
// goal feel like a second job instead of a personal thread woven through an otherwise-normal life.
//
// Pure, deterministic, zero LLM, zero wall-clock: same (characterId, gameDay, worldSeed) always
// yields the same boolean (mirrors convergence.ts's shouldConverge exactly). NPCs without a
// personalGoal are entirely unaffected by this module (callers gate on the profile field being
// present before applying the override; applyGoalErrandOverride itself is also a no-op on falsy
// personalGoal, defence in depth).

import { hashString } from "./seed.js";
import type { DailyTemplate, PlaceKind } from "./types.js";

/** Default cadence: about one "errand" day in every N (see AC-016.1's statistical band). */
export const GOAL_ERRAND_EVERY_N_DAYS = 4;

/** The shape of CharacterProfile.personalGoal (mirrored here to avoid a domain-layer coupling). */
export interface PersonalGoal {
  text: string;
  type: "fetch" | "deliver" | "talk";
  itemName?: string;
  targetId?: string;
}

/**
 * Deterministically decide whether `characterId` pursues its personal goal (an "errand" day) on
 * `gameDay`. Maps (worldSeed, characterId, gameDay) to a stable pseudo-random value via the same
 * hash the rest of the planning layer uses, then reduces modulo `everyNDays` — a hit on exactly
 * one residue class out of `everyNDays`, giving a ~1/everyNDays hit rate (WX-PLAN-AC-016.1).
 * `everyNDays<=0` → always false (degenerate cadence disabled, no divide-by-zero).
 */
export function shouldPursueGoalToday(
  characterId: string,
  gameDay: number,
  worldSeed: number | string,
  everyNDays: number = GOAL_ERRAND_EVERY_N_DAYS,
): boolean {
  if (everyNDays <= 0) return false;
  const h = hashString(`${worldSeed}|${characterId}|${gameDay}|goal-errand`);
  return h % everyNDays === 0;
}

/** Map a personal-goal type to the abstract PlaceKind its errand segment resolves against. */
function placeKindForGoalType(type: PersonalGoal["type"]): PlaceKind {
  if (type === "talk") return "public";
  return "market"; // fetch | deliver
}

/**
 * WX-PLAN-REQ-016 — rewrite the day's one "wander:true" mingling segment (the same segment
 * `applyConvergenceNarrowing`/`applyAwayFromHomeOverride` leave as the idle/social slot) into an
 * errand for the NPC's personal goal. `personalGoal` falsy → template returned unchanged (byte-
 * identical, WX-PLAN-AC-016.3 — NPCs without a goal, or old worlds missing the field, are
 * entirely unaffected). Only the FIRST segment with `wander === true` is touched; every other
 * segment is copied through untouched (WX-PLAN-AC-016.2). Pure; never mutates the input.
 */
export function applyGoalErrandOverride(
  template: DailyTemplate,
  personalGoal: PersonalGoal | null | undefined,
): DailyTemplate {
  if (!personalGoal) {
    return { roleBucket: template.roleBucket, items: template.items.map((it) => ({ ...it })) };
  }

  let replaced = false;
  const items = template.items.map((it) => {
    if (!replaced && it.wander) {
      replaced = true;
      return {
        ...it,
        plan: `为「${personalGoal.text}」奔忙`,
        motivation: "这件事一直记挂在心上，得抽空去办",
        activityTag: "goal" as const,
        placeKind: placeKindForGoalType(personalGoal.type),
        wander: true,
      };
    }
    return { ...it };
  });

  return { roleBucket: template.roleBucket, items };
}
