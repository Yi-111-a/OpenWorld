// server/src/agent-brain/planning-step.ts
//
// WX-PLAN-REQ-002/003/005/009/010 — the planning glue invoked by stepAiBrain (which is itself
// gated on WX_AGENT_BRAIN). This module is therefore NEVER reached when the brain is off, so
// the "gate off → byte-identical baseline" hard red line holds automatically (spec/016).
//
// Responsibilities (all inside the already-gated brain step):
//   - ensureDailyPlan(): once per NPC per game day, generate + persist a DailyPlan (offline
//     template; online = one env-gated `daily_plan` personalisation call). Idempotent per day.
//   - shouldDeliberate(): the WAKE-UP gate — an NPC only runs (possibly-LLM) deliberation at a
//     plan segment boundary / when its nextWakeAt tick has arrived; other ticks are FREE.
//   - planFollowMove(): the current segment's plan-follow move intent. PER-MAP aware
//     (WX-PLAN-REQ-009): resolution, bounds and walkability all come from the NPC's OWN map
//     (multi-map worlds have no global worldSize/point graph — the 2026-07-03 smoke bug).
//     Unresolvable target → STAY-IN-AREA wander around the current position, never a
//     degenerate global-bounds coordinate.
//   - emitPlanSegmentEvents(): appends existing-schema action_start/action_end events when an
//     NPC crosses a plan segment boundary, feeding the diary's schedule section (REQ-010).
//
// Design provenance: the daily-agenda decomposition is adapted (TS rewrite) from Stanford
// Generative Agents plan.py (Apache-2.0); the per-agent wake-up throttle is ported in spirit
// from a16z AI Town convex/aiTown/agent.ts (MIT) — an agent schedules its own next wake and
// stays free until then, instead of every tick invoking deliberation.

import type { GameTime } from "../types/index.js";
import type { CharacterManager } from "../core/character-manager.js";
import type { WorldManager } from "../core/world-manager.js";
import type { AgentIntent } from "./intent-schema.js";
import {
  generateDailyPlan,
  makePlaceResolver,
  decidePlanMove,
  stayInAreaMove,
  planSeed,
  hashString,
  periodForTick,
  nextPeriodBoundaryTick,
  pickCrossMapEveningTarget,
  pickCrossMapReturnHop,
  activityLabelFor,
  type DailyPlanClient,
  type MoodSnapshot,
  type PlaceResolver,
  type PlanResult,
  type Period,
  type ResolvedPlace,
  type ResolvedSegment,
  type SurvivalSnapshot,
  type WorldFacade,
} from "./planning/index.js";
import { moodForCharacter, effectiveThresholds } from "../core/mood.js";
import { thresholdModifierSumFor } from "../core/trait-library.js";
import * as economyStore from "../store/economy-store.js";
import * as needsStore from "../store/needs-store.js";
import {
  getCharacterPosition,
  getCharacterMapId,
  getCharacterIdsByMap,
  updateCharacterState,
} from "../store/character-state-store.js";
import { appendEvent } from "../store/event-store.js";
import { getDb } from "../store/db.js";
import { isPixelWalkable } from "../api/walkability.js";
import { generateId } from "../utils/id-generator.js";
import { settleNeeds, staminaDecayPerTick, NEEDS_MAX } from "../core/needs.js";
import { absoluteTick, getTicksPerScene } from "../utils/time-helpers.js";
import { getWorldDir } from "../utils/config-loader.js";
import {
  ensureTownCommonSenseSeeded,
  __resetTownKnowledgeCacheForTests,
  cardsFor,
} from "./town-knowledge.js";
import { locationCardAtExact } from "../core/locations.js";

const DEBUG = process.env.WX_BRAIN_DEBUG === "1";
function debug(...args: unknown[]): void {
  if (DEBUG) console.debug("[PlanningStep]", ...args);
}

/**
 * Per-NPC planning cache, in-memory, keyed by characterId. Holds the current game day's
 * resolved segments (so plan-follow doesn't re-resolve every tick) + the day it was built for
 * + the NPC's scheduled next-wake tick + the last segment we emitted events for. This is a
 * runtime cache ONLY — the authoritative plan is the persisted `character_states.daily_plan`;
 * the wake schedule derives from plan boundaries so it survives a restart by recomputation.
 */
interface PlanCacheEntry {
  gameDay: number;
  result: PlanResult;
  /** Absolute tick at which this NPC should next deliberate. */
  nextWakeAbsTick: number;
  /** The period whose action_start we last emitted (REQ-010 segment-transition tracking). */
  lastSegmentPeriod?: Period;
  /**
   * WX-LOC-REQ-007 — the map this plan was RESOLVED against. Plans are per-map (WX-PLAN-REQ-009:
   * points/bounds/walkability all come from one map), so when the NPC changes maps mid-day
   * (evening convergence travel, return trip) the cached plan's coordinates belong to the wrong
   * map and must be rebuilt — this was half of the 真机 day-12 accumulation bug (the stale plan
   * kept executing wrong-map coordinates that happened to be walkable).
   */
  builtForMapId: string | null;
  /**
   * WX-LOC-REQ-007 — the NPC's OWN home map (CharacterProfile.mapId), cached here because
   * planFollowMove has no CharacterManager handle. Drives the morning/night return trip.
   */
  homeMapId: string | null;
}
const planCache = new Map<string, PlanCacheEntry>();

/** Reset the in-memory cache (tests + world reload). Never affects authoritative state. */
export function __resetPlanningCacheForTests(): void {
  planCache.clear();
  __resetTownKnowledgeCacheForTests();
}

/** Minimal char facade so this file is unit-testable against the real manager. */
interface CharLike {
  getState(id: string): { location: string; dailyPlan: string | null };
  getProfile(id: string): { id: string; role?: string; traits?: string[] };
  updateState(id: string, patch: { dailyPlan?: string | null }): void;
}

// ---------------------------------------------------------------------------
// WX-PLAN-REQ-009 — per-map context. On a multi-map world the GLOBAL worldSize /
// mainAreaPoints are empty/null (structure-play), so everything below reads the
// NPC's OWN map via getCharacterMapId → getMapById. Single-map worlds keep the
// global view (behaviour unchanged).
// ---------------------------------------------------------------------------

interface MapContext {
  mapId: string | null;
  /** Pixel bounds of the NPC's map (per-map worldSize ?? global ?? null). */
  worldSize: { width: number; height: number; tileSize?: number } | null;
  /** Per-map walkable grid relative path, when the map declares one. */
  gridPath: string | undefined;
  /**
   * The map's own mainAreaPoints (per-map on multi-map worlds; global otherwise). `name` is
   * carried through (WX-PLAN-REQ-012 semantic resolution, spec/019) — optional because older
   * fixtures / normalizeMainAreaPoints defaults it to the point id, never actually absent at
   * runtime, but the type stays defensive for hand-built test facades.
   */
  points: { id: string; x: number; y: number; name?: string }[];
}

function mapContextOf(wm: WorldManager, characterId: string): MapContext {
  const mapId = safe(() => getCharacterMapId(characterId), null);
  const mapConfig = mapId ? safe(() => wm.getMapById(mapId), undefined) : undefined;

  const globalSize = safe(() => wm.getWorldSize(), null);
  const worldSize = (mapConfig?.worldSize ?? globalSize) as MapContext["worldSize"];
  const gridPath = mapConfig?.assets?.walkableGrid;

  // Per-map points when the map declares them; else the global point graph.
  const perMapPoints = (mapConfig?.mainAreaPoints ?? []) as MapContext["points"];
  const points =
    perMapPoints.length > 0
      ? perMapPoints
      : safe(() => wm.getMainAreaPoints() as MapContext["points"], []);

  return { mapId, worldSize, gridPath, points };
}

/** The bridge-equivalent walkability predicate for one NPC's map (WX-PLAN-AC-009.2). */
function walkableOn(ctx: MapContext): (x: number, y: number) => boolean {
  return (x, y) =>
    safe(
      () => isPixelWalkable(x, y, (ctx.worldSize ?? null) as never, ctx.gridPath),
      false,
    );
}

/**
 * Per-NPC map bounds for movement decisions. Returns null when the NPC's map size is
 * unknown — callers must then NOT produce coordinate targets (never guess a 32×32 world;
 * that guess is exactly what piled NPCs at the origin, WX-PLAN-REQ-009).
 */
export function mapBoundsOf(
  wm: WorldManager,
  characterId: string,
): { width: number; height: number } | null {
  const ctx = mapContextOf(wm, characterId);
  if (!ctx.worldSize) return null;
  return { width: ctx.worldSize.width, height: ctx.worldSize.height };
}

/** Build the WorldFacade for one NPC's map (per-map points; zones degrade gracefully). */
function facadeOf(wm: WorldManager, ctx: MapContext): WorldFacade {
  const anyWm = wm as unknown as {
    getMainAreaPointZone(id: string | null | undefined): string;
    getAvailableMainAreaZones(): string[];
  };
  const usingPerMapPoints =
    ctx.mapId !== null && ctx.points.length > 0 && safe(() => wm.getMainAreaPoints().length, 0) === 0;
  return {
    hasMainAreaPointGraph: () => ctx.points.length > 0,
    getMainAreaPoints: () => ctx.points,
    // Zone maps are computed from the GLOBAL graph only; per-map points have no zone map →
    // degrade to the "中" default so the resolver falls back to the any-point pool.
    getMainAreaPointZone: (id) =>
      usingPerMapPoints ? "中" : safe(() => anyWm.getMainAreaPointZone(id), "中"),
    getAvailableMainAreaZones: () =>
      usingPerMapPoints ? [] : safe(() => anyWm.getAvailableMainAreaZones(), []),
    mainLocationId: "main_area",
  };
}

/**
 * Wrap a resolver so every resolved coordinate is VALIDATED against the NPC's map:
 * integer pixels, inside worldSize, and isPixelWalkable (per-map grid). A failing
 * coordinate is stripped (place keeps its location, loses x/y) so plan-follow treats the
 * segment as location-scoped and stays in area instead of walking to garbage (AC-009.2/.3).
 */
function validatingResolver(inner: PlaceResolver, ctx: MapContext): PlaceResolver {
  const walkable = walkableOn(ctx);
  return {
    resolve(kind, seed): ResolvedPlace | null {
      const place = inner.resolve(kind, seed);
      if (!place) return null;
      if (place.x === null || place.y === null) return place;
      const x = Math.round(place.x);
      const y = Math.round(place.y);
      const size = ctx.worldSize;
      const inBounds = !!size && x >= 0 && y >= 0 && x < size.width && y < size.height;
      if (!inBounds || !walkable(x, y)) {
        debug(`stripped invalid resolved coord (${x},${y}) on map ${ctx.mapId ?? "-"}`);
        return { ...place, x: null, y: null };
      }
      return { ...place, x, y };
    },
  };
}

/** Read a settled survival snapshot (gold + settled stamina) for an NPC. ZERO LLM. */
function survivalOf(characterId: string, time: GameTime): SurvivalSnapshot {
  const gold = safe(() => economyStore.getGold(characterId), 0);
  const absTick = absoluteTick(time);
  const row = safe(() => needsStore.getNeedsRow(characterId), null);
  const decay = safe(() => staminaDecayPerTick(getTicksPerScene()), 0);
  const settled = row
    ? settleNeeds(row, absTick, decay)
    : { hp: NEEDS_MAX, stamina: NEEDS_MAX };
  return { gold, stamina: settled.stamina };
}

/**
 * WX-MOOD-REQ-002（spec/031 §4，中度阈值）—— read this NPC's real mood snapshot for the
 * planner's `applyMoodOverride`. Mirrors `survivalOf`'s shape/role exactly: ZERO LLM, reads
 * only existing memory data via `moodForCharacter`. `thresholdModifierSum` is now wired to
 * this NPC's real traits via `thresholdModifierSumFor(traits)` (mirrors the already-live
 * usage in dialogue-generator.ts); the caller passes `profile.traits` it already has in
 * scope, so no redundant `getProfile` lookup here. A profile with no/empty traits sums to
 * 0, matching the prior hardcoded behaviour byte-for-byte. Any failure degrades to `null`
 * (→ `generateDailyPlan`/`buildPlan` treat a null mood as "this NPC entirely unaffected by
 * the mood override", the pre-existing default), never throws.
 */
function moodOf(
  characterId: string,
  time: GameTime,
  traits: string[] | undefined,
): MoodSnapshot | null {
  try {
    const value = moodForCharacter(characterId, time);
    const thresholds = effectiveThresholds(thresholdModifierSumFor(traits));
    return { value, thresholds };
  } catch {
    return null;
  }
}

/** The NPC's anchor point id (its current main-area point) used as a "work" anchor, if any. */
function anchorPointIdOf(cm: CharacterManager, id: string): string | null {
  try {
    const st = cm.getState(id) as { mainAreaPointId?: string | null };
    return st.mainAreaPointId ?? null;
  } catch {
    return null;
  }
}

/**
 * WX-LOC-REQ-003 — read this NPC's profile-level home/work point ids (spec/025), if any.
 * Absent on older profiles (pre-spec/025) → both null, so makePlaceResolver falls back to the
 * existing anchorPointId/zone behaviour unchanged. Never throws.
 */
function ownedPointIdsOf(
  cm: CharacterManager,
  id: string,
): { homePointId: string | null; workPointId: string | null } {
  try {
    const profile = (cm as unknown as CharLike).getProfile(id) as {
      homePointId?: string | null;
      workPointId?: string | null;
    };
    return {
      homePointId: profile.homePointId ?? null,
      workPointId: profile.workPointId ?? null,
    };
  } catch {
    return { homePointId: null, workPointId: null };
  }
}

/**
 * WX-PLAN-REQ-002 — ensure the NPC has a DailyPlan for the current game day, generating +
 * persisting one if missing / stale. Idempotent per (npc, gameDay). Returns the resolved
 * PlanResult (from cache) for plan-follow. Never throws.
 *
 * @param client omit → offline template only; present → one `daily_plan` personalisation call.
 */
export async function ensureDailyPlan(
  characterId: string,
  cm: CharacterManager,
  wm: WorldManager,
  time: GameTime,
  client?: DailyPlanClient,
): Promise<PlanResult | null> {
  try {
    // WX-LOC-REQ-007 — plans are per-map: a cached plan is only valid while the NPC is still on
    // the map it was resolved against. When the NPC crossed maps since (evening convergence
    // travel out, or the return trip home), rebuild — a stale wrong-map plan is exactly what
    // made stranded NPCs execute their schedule against another map's identically-numbered
    // points (真机 day-12: 苏姐 tending 老周's bar because both are their map's "point_0").
    const currentMapIdForCache = safe(() => getCharacterMapId(characterId), null);
    const cached = planCache.get(characterId);
    if (
      cached &&
      cached.gameDay === time.day &&
      cached.builtForMapId === currentMapIdForCache
    ) {
      return cached.result;
    }

    const charLike = cm as unknown as CharLike;
    const profile = charLike.getProfile(characterId);
    const role = (profile as { role?: string }).role;
    const homeMapId = (profile as { mapId?: string | null }).mapId ?? null;
    // WX-PLAN-REQ-016 (spec/016) — personal goal, when present, makes this NPC's plan eligible
    // for the "goal errand" override (unaffected when the profile has none).
    const personalGoal = (
      profile as {
        personalGoal?: { text: string; type: "fetch" | "deliver" | "talk"; itemName?: string; targetId?: string } | null;
      }
    ).personalGoal ?? null;

    const worldName = safe(() => wm.getWorldName(), "world");
    const seed = planSeed(worldName, characterId, time.day);

    // WX-PLAN-REQ-009: resolve against the NPC's OWN map + validate every coordinate.
    const ctx = mapContextOf(wm, characterId);
    // WX-LOC-REQ-007 — homePointId/workPointId are ids of points on the NPC's OWN home map.
    // mainAreaPoint ids are per-map LOCAL ("point_0" exists on every map), so matching them
    // while the NPC is on a DIFFERENT map would silently bind to a different building (the
    // wrong-building half of the day-12 bug). Suppress them unless the NPC is on its home map
    // (or the world is single-map / profile has no mapId → nothing to suppress).
    const onHomeMap = homeMapId === null || ctx.mapId === null || ctx.mapId === homeMapId;
    const owned = onHomeMap
      ? ownedPointIdsOf(cm, characterId)
      : { homePointId: null, workPointId: null };
    const resolver = validatingResolver(
      makePlaceResolver(facadeOf(wm, ctx), {
        characterId,
        npcSeed: hashString(`${worldName}|${characterId}`) >>> 0,
        anchorPointId: anchorPointIdOf(cm, characterId),
        // WX-LOC-REQ-003 (spec/025) — profile-level home/work anchors, when present, take
        // priority inside makePlaceResolver over the transient anchorPointId / zone fallback.
        homePointId: owned.homePointId,
        workPointId: owned.workPointId,
      }),
      ctx,
    );

    const survival = survivalOf(characterId, time);
    // WX-MOOD-REQ-002（spec/031 §4）—— real mood snapshot, threaded the same way as `survival`
    // just above. A failure (or a genuinely neutral/absent mood signal) degrades to null,
    // which `buildPlan`/`applyMoodOverride` already treat as "unaffected" (byte-identical to
    // before this snapshot existed).
    const mood = moodOf(characterId, time, (profile as { traits?: string[] }).traits);

    // WX-LOC-REQ-005 (spec/025 §5) — one-time town-common-sense memory seeding. Idempotent
    // (per-worldDir + per-character caches inside town-knowledge.ts, plus a memory-tag dedup
    // inside seedTownCommonSense itself); cheap no-op on every call after the first per NPC.
    // Reached only via this already-WX_AGENT_BRAIN-gated path (never on the gate-off baseline).
    safe(() => ensureTownCommonSenseSeeded(characterId, cm, wm, getWorldDir(), time), undefined);

    const { result, plan } = await generateDailyPlan({
      characterId,
      role,
      gameDay: time.day,
      seed,
      resolver,
      survival,
      client,
      // WX-LOC-REQ-004 (spec/025 §4) — stable per-world seed for the convergence-window
      // probability decision, independent of the per-day plan seed.
      worldSeed: worldName,
      // WX-LOC-REQ-007 (spec/025 §7) — off its home map, the NPC's evening is a generic public
      // socialising stop (not its occupation semantics against the wrong map's buildings).
      awayFromHome: !onHomeMap,
      // WX-PLAN-REQ-016 (spec/016) — occasionally, this NPC's personal-goal errand replaces its
      // idle-mingling segment. No-op when the profile has no personalGoal.
      personalGoal,
      // WX-MOOD-REQ-002（spec/031 §4）—— real mood snapshot; null (failure/no signal) → this
      // NPC's plan is entirely unaffected by the mood override (byte-identical to before).
      mood,
    });

    // Persist the authoritative plan JSON (idempotent write).
    safe(() => charLike.updateState(characterId, { dailyPlan: JSON.stringify(plan) }), undefined);

    // Schedule the first wake at this tick's next segment boundary.
    const clock = sceneClockOf(wm);
    const boundaryTick = nextPeriodBoundaryTick(
      time.tick,
      clock.startHour,
      clock.minutesPerTick,
      clock.ticksPerDay,
    );
    // WX-LOC-REQ-007 — a SAME-DAY rebuild means the NPC just changed maps (evening convergence
    // arrival / return-trip hop). Wake it immediately ("arrived somewhere new → look around",
    // the same wake-on-event spirit as the a16z throttle this file already ports): without this,
    // a traveller that arrives right next to the destination's residents stays on FREE
    // plan-follow until the next period boundary and never gets a decide() call — i.e. it can
    // stand at the bar beside 老周 all evening without ever being ABLE to start a conversation
    // (the follow-up 真机 finding on top of the one-way-accumulation bug). A fresh new-day plan
    // keeps the existing next-boundary schedule unchanged.
    const isSameDayMapChangeRebuild = cached?.gameDay === time.day;
    const nextWakeAbsTick = isSameDayMapChangeRebuild
      ? absoluteTick(time)
      : absoluteTick({ day: time.day, tick: boundaryTick });

    planCache.set(characterId, {
      gameDay: time.day,
      result,
      nextWakeAbsTick,
      // WX-LOC-REQ-007 — remember which map this plan was resolved against + the NPC's own
      // home map (drives the plan-rebuild-on-map-change above and the return trip below).
      builtForMapId: ctx.mapId,
      homeMapId,
      // Preserve segment-event tracking across a same-day rebuild (map change): without this,
      // emitPlanSegmentEvents would re-emit an action_start for the segment it already announced.
      lastSegmentPeriod: cached?.gameDay === time.day ? cached.lastSegmentPeriod : undefined,
    });
    return result;
  } catch (err) {
    debug("ensureDailyPlan failed (skipped):", (err as Error)?.message ?? err);
    return null;
  }
}

/**
 * WX-PLAN-REQ-005 — the wake-up gate. Returns true iff the NPC should run (possibly-LLM)
 * deliberation THIS tick: its scheduled nextWakeAbsTick has arrived, or `interrupted` (an
 * event / dialogue invite reached it). Otherwise the NPC stays on free plan-follow.
 * When it returns true it also advances the schedule to the next boundary.
 */
export function shouldDeliberate(
  characterId: string,
  time: GameTime,
  wm: WorldManager,
  interrupted = false,
): boolean {
  const entry = planCache.get(characterId);
  if (!entry) return true; // no plan yet → allow deliberation (ensureDailyPlan will run)
  const absNow = absoluteTick(time);
  if (!interrupted && absNow < entry.nextWakeAbsTick) return false;

  // Woke up (boundary reached or interrupted): schedule the next boundary.
  const clock = sceneClockOf(wm);
  const boundaryTick = nextPeriodBoundaryTick(
    time.tick,
    clock.startHour,
    clock.minutesPerTick,
    clock.ticksPerDay,
  );
  entry.nextWakeAbsTick = absoluteTick({ day: time.day, tick: boundaryTick });
  return true;
}

/**
 * WX-PLAN-REQ-003/009 — the current period's plan-follow move for an NPC, fully per-map:
 * bounds + walkability come from the NPC's own map. Resolution order:
 *   1. valid segment coordinate → move_to it (wander block → seeded walkable roam near it);
 *   2. no valid coordinate → STAY-IN-AREA: seeded walkable roam around the CURRENT position;
 *   3. unknown position or unknown map size → null (caller may use its legacy decision; with
 *      no map size no coordinate intent is ever fabricated — no degenerate 32×32 fallback).
 *
 * @param seed per-decision seed (tick + agent-derived) for reproducible wander.
 */
export function planFollowMove(
  characterId: string,
  time: GameTime,
  wm: WorldManager,
  seed: number,
): AgentIntent | null {
  const entry = planCache.get(characterId);
  if (!entry || entry.gameDay !== time.day) return null;

  const ctx = mapContextOf(wm, characterId);
  if (!ctx.worldSize) return null; // unknown map size → never fabricate a coordinate
  const bounds = { width: ctx.worldSize.width, height: ctx.worldSize.height };
  const walkable = walkableOn(ctx);

  const segment = currentSegment(entry.result.segments, time, wm);

  // WX-ACT-REQ-002 (spec/028) — display-only "current plan activity" label, a field
  // completely independent of the legacy currentAction/currentActionTarget system (never
  // read by needs-manager/action-executor). Synced every plan-follow tick so it tracks the
  // NPC's current segment (and clears when the segment can't be determined this tick).
  syncPlanActivityLabel(characterId, segment);

  // WX-PLAN-REQ-015 (spec/023 §2) — cross-map evening convergence: an NPC alone on its own map
  // (docs/living-town-plan.md §3 tail: 苏姐@cell_0_1/铁锤@cell_1_1) never accumulates any
  // conversation because start_conversation requires same-map co-location. During the evening
  // convergence window ONLY, an isolated NPC may travel to an adjacent map instead of its normal
  // same-map plan-follow move. Non-isolated NPCs / other periods are completely unaffected
  // (pickCrossMapEveningTarget returns null for both cases → falls straight through to the
  // existing same-map decidePlanMove path, byte-identical to before this change).
  if (segment?.period === "evening") {
    const crossMapIntent = crossMapEveningIntent(characterId, ctx.mapId, wm, seed);
    if (crossMapIntent) return crossMapIntent;
  }

  // WX-LOC-REQ-007 (spec/025 §7) — the RETURN trip: during the morning/night windows, an NPC
  // that is NOT on its own home map travels back (one mapGraph hop per tick, same travel channel
  // spec/023's evening convergence uses). Evening is deliberately excluded (going out at night
  // is the spec/023 feature; never coming home was the bug — 真机 day-12: all 6 NPCs accumulated
  // one-way onto cell_0_0). Same-map NPCs / single-map worlds fall straight through (null),
  // byte-identical to before this change.
  if (segment?.period === "morning" || segment?.period === "night") {
    const returnIntent = crossMapReturnIntent(ctx.mapId, entry.homeMapId, wm);
    if (returnIntent) return returnIntent;
  }

  const move = decidePlanMove(segment, bounds, seed, walkable);
  if (!move.fallback && move.intent) return move.intent;

  // Stay-in-area fallback around the current authoritative position (WX-PLAN-AC-009.3).
  const pos = safe(() => getCharacterPosition(characterId), null);
  return stayInAreaMove(pos, bounds, seed, walkable);
}

/**
 * WX-PLAN-REQ-015 (spec/023 §2) — evening-only cross-map convergence decision for one NPC.
 * Isolation = this NPC is the ONLY character currently on its own map (getCharacterIdsByMap
 * length <= 1). Adjacency comes from the world's mapGraph (outgoing edges from mapId). Both
 * reads are per-tick snapshots — never throws, degrades to null (→ caller falls through to the
 * existing same-map behaviour) on any lookup failure.
 */
function crossMapEveningIntent(
  characterId: string,
  mapId: string | null,
  wm: WorldManager,
  seed: number,
): AgentIntent | null {
  if (!mapId) return null;
  try {
    const residents = getCharacterIdsByMap(mapId);
    const isIsolated = residents.length <= 1; // only self (or a stale/empty read) present
    if (!isIsolated) return null;

    const view = wm.getMultiMapView();
    const adjacentMapIds = view.mapGraph
      .filter((e) => e.fromMapId === mapId)
      .map((e) => e.toMapId);

    // WX-LOC-REQ-007 (spec/025 §7) — prefer the most POPULATED adjacent map: travelling to
    // another empty map just relocates the isolation (真机 finding: two isolated NPCs
    // coin-flip-swapping maps and staying alone). Count reads are per-tick snapshots; a failed
    // read degrades to the unweighted pick (existing behaviour).
    const residentCounts = new Map<string, number>();
    for (const adjacent of new Set(adjacentMapIds)) {
      residentCounts.set(
        adjacent,
        safe(() => getCharacterIdsByMap(adjacent).length, 0),
      );
    }

    const target = pickCrossMapEveningTarget(mapId, isIsolated, adjacentMapIds, seed, residentCounts);
    if (!target) return null;

    return { kind: "travel_to_map", toMapId: target.mapId };
  } catch {
    return null;
  }
}

/**
 * WX-LOC-REQ-007 (spec/025 §7) — the morning/night RETURN trip decision for one NPC: when its
 * current map differs from its own home map, hop one mapGraph edge toward home (BFS shortest
 * path, pickCrossMapReturnHop). Reuses the exact same `travel_to_map` intent channel as the
 * spec/023 evening convergence (no new travel system). Never throws; any failure degrades to
 * null → the caller falls through to the existing same-map plan-follow behaviour (the NPC
 * stays put and keeps using semantic points, i.e. the pre-fix status quo).
 */
function crossMapReturnIntent(
  currentMapId: string | null,
  homeMapId: string | null,
  wm: WorldManager,
): AgentIntent | null {
  if (!currentMapId || !homeMapId || currentMapId === homeMapId) return null;
  try {
    const view = wm.getMultiMapView();
    const hop = pickCrossMapReturnHop(currentMapId, homeMapId, view.mapGraph);
    if (!hop) return null;
    return { kind: "travel_to_map", toMapId: hop };
  } catch {
    return null;
  }
}

/**
 * WX-PLAN-REQ-010 — emit existing-schema action_start/action_end events when the NPC
 * crosses a plan segment boundary (data.actionType="plan_segment", data.actionName=the
 * segment's plan text). Feeds the diary's schedule section. Appends directly to the event
 * store in one transaction (mirrors the intent-bridge pattern; not merged into the tick
 * batch to avoid double-append). Gate-off never reaches this (stepAiBrain early-returns).
 * Never throws.
 */
export function emitPlanSegmentEvents(
  characterId: string,
  cm: CharacterManager,
  wm: WorldManager,
  time: GameTime,
): void {
  try {
    const entry = planCache.get(characterId);
    if (!entry || entry.gameDay !== time.day) return;
    const segment = currentSegment(entry.result.segments, time, wm);
    if (!segment || entry.lastSegmentPeriod === segment.period) return;

    const prevPeriod = entry.lastSegmentPeriod;
    const prev = prevPeriod
      ? entry.result.segments.find((s) => s.period === prevPeriod) ?? null
      : null;
    const location = safe(
      () => (cm as unknown as CharLike).getState(characterId).location,
      "main_area",
    );

    // WX-LOC-REQ-006 (spec/025 §6) — prepend the location's semantic name to actionName when the
    // segment's resolved (mapId,x,y) exactly matches a known location card. No match (wander
    // segments, worlds without locations.json, etc.) → actionName is left byte-identical to the
    // pre-spec/025 behaviour (backward compatible, WX-LOC-AC-006.3).
    const npcMapId = safe(() => getCharacterMapId(characterId), null);
    const worldDir = safe(() => getWorldDir(), null);
    const cards = worldDir ? safe(() => cardsFor(worldDir, wm), []) : [];
    const actionNameFor = (seg: ResolvedSegment): string => {
      const card = locationCardAtExact(cards, npcMapId, seg.place?.x ?? null, seg.place?.y ?? null);
      return card ? `在${card.name}${seg.plan}` : seg.plan;
    };

    const tx = getDb().transaction(() => {
      if (prev) {
        appendEvent({
          id: generateId(),
          gameDay: time.day,
          gameTick: time.tick,
          type: "action_end",
          actorId: characterId,
          location,
          data: {
            actionType: "plan_segment",
            actionName: actionNameFor(prev),
            period: prev.period,
            location: prev.place?.location,
          },
          tags: ["plan", "brain", "action_end"],
        });
      }
      appendEvent({
        id: generateId(),
        gameDay: time.day,
        gameTick: time.tick,
        type: "action_start",
        actorId: characterId,
        location,
        data: {
          actionType: "plan_segment",
          actionName: actionNameFor(segment),
          period: segment.period,
          location: segment.place?.location,
          reason: segment.motivation,
        },
        tags: ["plan", "brain"],
      });
    });
    tx();

    entry.lastSegmentPeriod = segment.period;
  } catch (err) {
    debug("emitPlanSegmentEvents failed (skipped):", (err as Error)?.message ?? err);
  }
}

/** The resolved segment for the NPC's current period. */
export function currentSegment(
  segments: ResolvedSegment[],
  time: GameTime,
  wm: WorldManager,
): ResolvedSegment | null {
  const clock = sceneClockOf(wm);
  const period = periodForTick(time.tick, clock.startHour, clock.minutesPerTick);
  return segments.find((s) => s.period === period) ?? null;
}

/** Scene clock: start hour + REAL minutes/tick + ticks/day (from the live SceneConfig). */
function sceneClockOf(wm: WorldManager): {
  startHour: number;
  minutesPerTick: number;
  ticksPerDay: number;
} {
  let startHour = 8;
  let minutesPerTick = 15;
  try {
    const cfg = (
      wm as unknown as {
        getSceneConfig(): { startTime?: string; tickDurationMinutes?: number };
      }
    ).getSceneConfig();
    const [h] = (cfg.startTime ?? "08:00").split(":");
    const n = Number(h);
    if (Number.isFinite(n)) startHour = n;
    if (Number.isFinite(cfg.tickDurationMinutes)) {
      minutesPerTick = Math.max(1, Number(cfg.tickDurationMinutes));
    }
  } catch {
    /* keep defaults */
  }
  const ticksPerDay = safe(() => getTicksPerScene(), 96);
  return { startHour, minutesPerTick, ticksPerDay };
}

/**
 * WX-ACT-REQ-002 (spec/028) — write the display-only planActivityLabel from the current
 * segment's activityTag (null when the segment can't be determined this tick). Writes
 * directly to the store (mirrors this file's existing getCharacterPosition/getCharacterMapId
 * direct-store reads) — NOT via CharacterManager, and NEVER touches currentAction/
 * currentActionTarget. Never throws.
 */
function syncPlanActivityLabel(characterId: string, segment: ResolvedSegment | null): void {
  const label = segment ? activityLabelFor(segment.activityTag) : null;
  safe(() => updateCharacterState(characterId, { planActivityLabel: label }), undefined);
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}
