// server/src/agent-brain/planning/types.ts
//
// Plain value types for the NPC daily-planning layer (WX-PLAN-REQ-001..007, spec/016).
//
// These are pure data — no DB handle, no world manager. The template library
// (templates.ts) and the deterministic planner (planner.ts) operate ONLY on these
// types + an injected PlaceResolver, so they are unit-testable without booting a world
// and are byte-reproducible from a seed (WX-PLAN-AC-001 / red line "确定性可复现").
//
// Design provenance: the "daily agenda → segmented schedule" decomposition is adapted
// (as a TS rewrite, not a code copy) from Stanford Generative Agents
// (generative_agents/reverie/backend_server/persona/cognitive_modules/plan.py, Apache-2.0).

import type { PlanItem } from "../../types/character.js";

/** The five ordered periods of a game day (mirrors PlanItem.period). */
export const PERIODS = ["morning", "midday", "afternoon", "evening", "night"] as const;
export type Period = (typeof PERIODS)[number];

/**
 * Abstract place kinds a template segment may target. The PlaceResolver (built from the
 * world in the sim layer) maps a PlaceKind to a concrete target. Templates never hardcode
 * coordinates or world-specific location ids — they speak in PlaceKinds (WX-PLAN-REQ-001).
 */
export type PlaceKind =
  | "home" // the NPC's dwelling / rest place
  | "work" // the NPC's primary workplace (bar, workshop, docks, stall, ...)
  | "market" // the town market / trading area
  | "public" // a general public gathering spot (main plaza / street)
  | "eatery"; // where the NPC eats (may resolve to market/public if none)

/** Coarse activity tag used for assertions + survival rewrites (not shown to players). */
export type ActivityTag =
  | "open_shop" // running one's business / serving
  | "work" // labouring at one's workplace
  | "trade" // buying / selling at market
  | "socialize" // idle mingling in public
  | "rest" // sleeping / resting at home
  | "eat" // eating
  | "goal"; // WX-PLAN-REQ-016 — pursuing the NPC's personal goal (errand)

/** One planned segment before it is resolved to a concrete world target. */
export interface TemplateItem {
  period: Period;
  /** Human-readable activity description (may be personalised online). */
  plan: string;
  /** Why the NPC does this (motivation), kept for the persisted PlanItem. */
  motivation: string;
  /** Abstract place this segment happens at. */
  placeKind: PlaceKind;
  /** Coarse tag for assertions + survival rewrites. */
  activityTag: ActivityTag;
  /**
   * A "wander block": the NPC roams within a radius of the resolved place (a seeded
   * random walk — the source of chance encounters, plan §4.1). Non-wander segments
   * head to a fixed point in the place.
   */
  wander: boolean;
}

/** A full five-segment template (before world resolution / personalisation). */
export interface DailyTemplate {
  /** The role keyword bucket this template was chosen for (for debugging / tests). */
  roleBucket: string;
  items: TemplateItem[];
}

/**
 * A concrete resolved target for a place. Either a mainAreaPoint (pixel graph world) or
 * a location-only target (world without a point graph). `x`/`y` present → the sim layer
 * can emit a move_to coordinate; absent → the segment is location-scoped only.
 */
export interface ResolvedPlace {
  location: string;
  pointId: string | null;
  x: number | null;
  y: number | null;
}

/**
 * Maps an abstract PlaceKind to a concrete world target for a given NPC + seed. Injected
 * by the sim layer (built from WorldManager). Pure w.r.t. its inputs (seed-stable).
 * MUST NOT throw; returns null when the world cannot resolve the kind (planner then
 * degrades that segment to location-only / falls back).
 */
export interface PlaceResolver {
  resolve(kind: PlaceKind, seed: number): ResolvedPlace | null;
}

/** The NPC survival snapshot the planner reads to apply pressure rewrites (WX-PLAN-REQ-007). */
export interface SurvivalSnapshot {
  gold: number;
  /** Settled stamina 0–100 (already time-decayed by the caller). */
  stamina: number;
}

/**
 * WX-MOOD-REQ-002（spec/031 §4，中度阈值）—— the NPC mood snapshot the planner reads to apply
 * the mood-override rewrite (`applyMoodOverride`), mirroring `SurvivalSnapshot`'s shape/role.
 * `thresholds` is the caller-computed `effectiveThresholds(thresholdModifierSum)` result
 * (core/mood.ts) — the planner itself never imports mood.ts (keeps planner.ts's existing
 * zero-cross-module-import posture for its pure rewrite functions, mirrors how
 * `SurvivalSnapshot` carries pre-settled values rather than raw needs state).
 */
export interface MoodSnapshot {
  /** Current mood value (already computed by the caller, e.g. moodForCharacter). */
  value: number;
  thresholds: {
    minor: number;
    major: number;
    extreme: number;
  };
}

/** Re-export PlanItem so downstream imports have one place. */
export type { PlanItem };
