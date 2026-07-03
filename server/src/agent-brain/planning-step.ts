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
  type DailyPlanClient,
  type PlaceResolver,
  type PlanResult,
  type Period,
  type ResolvedPlace,
  type ResolvedSegment,
  type SurvivalSnapshot,
  type WorldFacade,
} from "./planning/index.js";
import * as economyStore from "../store/economy-store.js";
import * as needsStore from "../store/needs-store.js";
import {
  getCharacterPosition,
  getCharacterMapId,
  getCharacterIdsByMap,
} from "../store/character-state-store.js";
import { appendEvent } from "../store/event-store.js";
import { getDb } from "../store/db.js";
import { isPixelWalkable } from "../api/walkability.js";
import { generateId } from "../utils/id-generator.js";
import { settleNeeds, staminaDecayPerTick, NEEDS_MAX } from "../core/needs.js";
import { absoluteTick, getTicksPerScene } from "../utils/time-helpers.js";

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
}
const planCache = new Map<string, PlanCacheEntry>();

/** Reset the in-memory cache (tests + world reload). Never affects authoritative state. */
export function __resetPlanningCacheForTests(): void {
  planCache.clear();
}

/** Minimal char facade so this file is unit-testable against the real manager. */
interface CharLike {
  getState(id: string): { location: string; dailyPlan: string | null };
  getProfile(id: string): { id: string; role?: string };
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
    const cached = planCache.get(characterId);
    if (cached && cached.gameDay === time.day) return cached.result;

    const charLike = cm as unknown as CharLike;
    const profile = charLike.getProfile(characterId);
    const role = (profile as { role?: string }).role;

    const worldName = safe(() => wm.getWorldName(), "world");
    const seed = planSeed(worldName, characterId, time.day);

    // WX-PLAN-REQ-009: resolve against the NPC's OWN map + validate every coordinate.
    const ctx = mapContextOf(wm, characterId);
    const resolver = validatingResolver(
      makePlaceResolver(facadeOf(wm, ctx), {
        characterId,
        npcSeed: hashString(`${worldName}|${characterId}`) >>> 0,
        anchorPointId: anchorPointIdOf(cm, characterId),
      }),
      ctx,
    );

    const survival = survivalOf(characterId, time);

    const { result, plan } = await generateDailyPlan({
      characterId,
      role,
      gameDay: time.day,
      seed,
      resolver,
      survival,
      client,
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
    const nextWakeAbsTick = absoluteTick({ day: time.day, tick: boundaryTick });

    planCache.set(characterId, { gameDay: time.day, result, nextWakeAbsTick });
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

    const target = pickCrossMapEveningTarget(mapId, isIsolated, adjacentMapIds, seed);
    if (!target) return null;

    return { kind: "travel_to_map", toMapId: target.mapId };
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
            actionName: prev.plan,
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
          actionName: segment.plan,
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

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}
