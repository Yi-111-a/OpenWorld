// server/src/simulation/director.ts
// WX-DIR-REQ-001/002 — the director trigger: when drama has been low for 2 game days,
// seed-inject a narrative event (+ optional per-role memories) once per game day at tick 0.
//
// Gated on WX_AGENT_BRAIN (mirrors agent-brain/step.ts's isBrainEnabled). Default OFF: the
// caller (simulation-engine.ts) only calls maybeDirect() when the gate is already on, and this
// module double-checks the gate itself as a defence-in-depth measure (a future call site that
// forgets the gate check still gets a no-op). Never throws; a failure anywhere degrades to
// { triggered:false, memoriesWritten:0 } so a tick is never broken by a director failure.
//
// "Reuse god broadcast's internal mechanism, not HTTP" — server/src/api/routes/god.ts has no
// extracted internal function (its logic is inline in the Express handler) and is a forbidden
// path for this spec (spec/023 §5). This module therefore calls the SAME underlying primitives
// the broadcast handler calls (eventStore.appendEvent + memoryManager.addMemory) directly,
// mirroring its event/memory shape exactly, without touching god.ts.
//
// Spec: spec/023-living-town-director.md.

import type { GameTime, SimulationEvent } from "../types/index.js";
import type { WorldManager } from "../core/world-manager.js";
import type { CharacterManager } from "../core/character-manager.js";
import * as eventStore from "../store/event-store.js";
import { generateId } from "../utils/id-generator.js";
import {
  DIRECTOR_SEEDS,
  pickDirectorSeed,
  pickThemedDirectorSeed,
  hashString,
  type DirectorSeedEvent,
} from "./director-seeds.js";
import { getAllRelationships, type RelationshipRow } from "../store/relationship-store.js";
import { AFFINITY_ENEMY_AT } from "../core/relationship.js";
import { moodForCharacter, MINOR_THRESHOLD } from "../core/mood.js";

/**
 * Per-EVENT mean dramScore threshold below which the town is considered "低迷" (quantified).
 * Calibration (real structure-play world, WX_AGENT_BRAIN=1 offline, 3 game days): a normal
 * simulated day produces ~150-170 events with a per-event mean of 0.43-0.49 (dialogue `turn`
 * phases score 0, completes 3+, event_triggered 5) — a lively-but-undramatic town sits well
 * under 2.0, while a day whose dialogues carry real drama tags (conflict/betrayal/mystery,
 * +2..+4 each) pushes the mean above it. A per-DAY SUM metric was rejected: at ~75 points/day
 * for even the flattest town it could never dip under any sane threshold, leaving the director
 * permanently dormant in live worlds (found by the 3-game-day self-verification run).
 */
export const DRAMA_LOW_THRESHOLD = 2.0;
/** A seed id may not be picked again within this many game days of its last use. */
export const DIRECTOR_COOLDOWN_DAYS = 7;
/** Global-state key holding the JSON array of `{seedId, day}` recently-used records. */
const USED_SEEDS_GLOBAL_KEY = "director:used_seeds";

/**
 * WX-DIR-REQ-003（spec/023 扩展）— relationship-signal thresholds. A pair whose affinity has
 * sunk to/below `AFFINITY_ENEMY_AT`（-50，core/relationship.ts 既有"仇人"判定线）counts as a
 * live conflict; a pair notably negative but not (yet) enemy-level — between `AFFINITY_ENEMY_AT`
 * (exclusive) and this floor (inclusive) — counts as "recovering, reconciliation-worthy". Pairs
 * at/above the floor (normal 陌生人/熟人/朋友 range) carry no relationship signal.
 */
export const RECONCILIATION_AFFINITY_FLOOR = -20;

export interface RelationshipPairSignal {
  aId: string;
  bId: string;
  affinity: number;
}

export interface RelationshipSignal {
  conflictPairs: RelationshipPairSignal[];
  reconciliationPairs: RelationshipPairSignal[];
}

/**
 * WX-DIR-REQ-003 — pure function: classify relationship rows into conflict/reconciliation
 * pairs. A pair may appear as two directional rows (a→b, b→a) with different affinity values;
 * they're normalized to a single pair (ids sorted, so order of input rows doesn't matter) using
 * the MORE SEVERE (more negative) affinity of the two directions — either side feeling strongly
 * negative is a real signal. Deterministic: no RNG/wall-clock, output order sorted by pair key.
 */
export function evaluateRelationshipSignal(rows: RelationshipRow[]): RelationshipSignal {
  const bestByPair = new Map<string, RelationshipPairSignal>();
  for (const row of rows) {
    if (row.affinity > RECONCILIATION_AFFINITY_FLOOR) continue; // normal range, no signal
    const [aId, bId] = [row.fromId, row.toId].sort();
    const key = `${aId}|${bId}`;
    const existing = bestByPair.get(key);
    if (!existing || row.affinity < existing.affinity) {
      bestByPair.set(key, { aId, bId, affinity: row.affinity });
    }
  }
  const conflictPairs: RelationshipPairSignal[] = [];
  const reconciliationPairs: RelationshipPairSignal[] = [];
  for (const pair of bestByPair.values()) {
    if (pair.affinity <= AFFINITY_ENEMY_AT) conflictPairs.push(pair);
    else reconciliationPairs.push(pair);
  }
  const byKey = (a: RelationshipPairSignal, b: RelationshipPairSignal) =>
    `${a.aId}|${a.bId}`.localeCompare(`${b.aId}|${b.bId}`);
  conflictPairs.sort(byKey);
  reconciliationPairs.sort(byKey);
  return { conflictPairs, reconciliationPairs };
}

/**
 * WX-DIR-REQ-003 — pure function: town-wide mood is "sustained low" iff the average of the
 * given per-character mood values is below `threshold`. Empty input → false (no characters
 * doesn't count as a low-mood town — never NaN).
 */
export function evaluateTownMoodSignal(moods: number[], threshold: number): boolean {
  if (moods.length === 0) return false;
  const avg = moods.reduce((sum, m) => sum + m, 0) / moods.length;
  return avg < threshold;
}

/** Replace `{a}`/`{b}` template placeholders with real character names (director-seeds.ts's
 * relationship-themed seed templates use these; no-op on seeds without them). */
function fillRelationshipTemplate(text: string, aName: string, bName: string): string {
  return text.split("{a}").join(aName).split("{b}").join(bName);
}

/** Gate check — mirrors agent-brain/step.ts's isBrainEnabled (same env var, same semantics). */
export function isDirectorEnabled(): boolean {
  return process.env.WX_AGENT_BRAIN === "1";
}

/**
 * Per-EVENT mean dramScore across `events` (which the caller has already scoped to the desired
 * day range). Empty `events` → 0 (treated as "low drama", never NaN). Missing dramScore counts
 * as 0 (turn-phase dialogue events and most passive events are persisted with 0/undefined).
 */
export function averageDramaScorePerEvent(events: SimulationEvent[]): number {
  if (events.length === 0) return 0;
  const sum = events.reduce((acc, e) => acc + (e.dramScore ?? 0), 0);
  return sum / events.length;
}

interface UsedSeedRecord {
  seedId: string;
  day: number;
}

function readUsedSeeds(worldManager: WorldManager): UsedSeedRecord[] {
  try {
    const raw = worldManager.getGlobal(USED_SEEDS_GLOBAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is UsedSeedRecord =>
        r && typeof r.seedId === "string" && typeof r.day === "number",
    );
  } catch {
    return [];
  }
}

function writeUsedSeeds(worldManager: WorldManager, records: UsedSeedRecord[]): void {
  try {
    worldManager.setGlobal(USED_SEEDS_GLOBAL_KEY, JSON.stringify(records));
  } catch {
    /* best-effort persistence only; a failed write just means the cooldown resets */
  }
}

/** Optional online polish client — text-only, never touches authoritative state (WX-SEC-REQ-001). */
export interface DirectorPolishClient {
  polish(seed: DirectorSeedEvent): Promise<string | null> | string | null;
}

export interface MaybeDirectParams {
  worldManager: WorldManager;
  characterManager: CharacterManager;
  /** The current (new-day) game time; used both for the event timestamp and the seed derivation. */
  gameTime: GameTime;
  /** Optional online broadcast-text polish. Omitted / failing → falls back to the seed's template. */
  polishClient?: DirectorPolishClient;
  /** Injectable seed library (defaults to DIRECTOR_SEEDS); tests use this to shrink the pool. */
  seeds?: DirectorSeedEvent[];
  /**
   * WX-DIR-REQ-003 — relationship rows to evaluate for conflict/reconciliation signals.
   * Defaults to `getAllRelationships()` (real store read). Tests inject a fixed list.
   */
  getRelationships?: () => RelationshipRow[];
  /**
   * WX-DIR-REQ-003 — per-character mood lookup for the town-wide mood signal. Defaults to
   * `moodForCharacter` (core/mood.ts, real memory-derived mood). Tests inject a fixed value.
   */
  moodForCharacterFn?: (characterId: string, gameTime: GameTime) => number;
}

/**
 * WX-DIR-REQ-003 — why this invocation triggered (or would have). `"drama"` = the original
 * low-drama-for-2-days path; the other three are the relationship/mood signal extensions.
 */
export type DirectorTriggerReason =
  | "drama"
  | "relationship_conflict"
  | "relationship_reconciliation"
  | "town_mood";

export interface MaybeDirectResult {
  triggered: boolean;
  seedId?: string;
  triggerReason?: DirectorTriggerReason;
  event?: SimulationEvent;
  memoriesWritten: number;
}

const NOT_TRIGGERED: MaybeDirectResult = { triggered: false, memoriesWritten: 0 };

/**
 * WX-DIR-REQ-001/002/003 — the gated trigger. Checks (in priority order) whether: (1) a
 * relationship pair has sunk to conflict level, (2) a pair is reconciliation-worthy, (3) the
 * town's mood has been sustained-low, or (4) drama has been low for 2 game days — the FIRST of
 * these that holds decides whether/what to inject (relationship/mood signals fire even when
 * drama is otherwise "fine", since they're independent evidence something is brewing). On a
 * hit, seed-injects one narrative event (+ optional per-role memories), respecting a
 * 7-game-day no-repeat cooldown per seed id. Pure with respect to RNG (all selection is
 * FNV1a-hash-seeded from worldName+day, never Math.random/wall-clock).
 */
export async function maybeDirect(params: MaybeDirectParams): Promise<MaybeDirectResult> {
  if (!isDirectorEnabled()) return NOT_TRIGGERED;

  try {
    const { worldManager, characterManager, gameTime } = params;
    // Not enough history yet (day 0/1/2 — fewer than 2 REAL historical days, since the world
    // starts at day 1) — treat as "insufficient data", never trigger any path (WX-DIR-REQ-003
    // off-by-one fix: previously `< 2` let day===2 through with only 1 real historical day,
    // which test/experiment-bar-night.test.ts's live run proved disrupts gossip-diffusion
    // measurement by injecting an unwanted early director event).
    if (gameTime.day < 3) return NOT_TRIGGERED;

    const seeds = params.seeds ?? DIRECTOR_SEEDS;
    const usedRecords = readUsedSeeds(worldManager).filter(
      (r) => r.day >= gameTime.day - DIRECTOR_COOLDOWN_DAYS,
    );
    const usedIds = usedRecords.map((r) => r.seedId);
    const worldName = safe(() => worldManager.getWorldName(), "world");
    const seedNum = hashString(`${worldName}|director|${gameTime.day}`) | 0;

    // ---- WX-DIR-REQ-003: relationship-conflict / reconciliation signals (checked first — an
    // active feud or reconciliation opportunity is worth surfacing even on an otherwise-normal
    // drama day) ----
    const relationshipRows = (params.getRelationships ?? getAllRelationships)();
    const relationshipSignal = evaluateRelationshipSignal(relationshipRows);

    let triggerReason: DirectorTriggerReason | undefined;
    let seed: DirectorSeedEvent | null = null;
    let relationshipPair: RelationshipPairSignal | undefined;

    if (relationshipSignal.conflictPairs.length > 0) {
      relationshipPair = relationshipSignal.conflictPairs[0];
      seed = pickThemedDirectorSeed(seeds, usedIds, seedNum, "conflict") ?? pickDirectorSeed(seeds, usedIds, seedNum);
      if (seed) triggerReason = "relationship_conflict";
    }
    if (!seed && relationshipSignal.reconciliationPairs.length > 0) {
      relationshipPair = relationshipSignal.reconciliationPairs[0];
      seed = pickThemedDirectorSeed(seeds, usedIds, seedNum, "reconciliation") ?? pickDirectorSeed(seeds, usedIds, seedNum);
      if (seed) triggerReason = "relationship_reconciliation";
    }

    // ---- WX-DIR-REQ-003: sustained-low town mood signal ----
    if (!seed) {
      const moodFn = params.moodForCharacterFn ?? ((id: string, gt: GameTime) => moodForCharacter(id, gt));
      const moods = characterManager
        .getAllProfiles()
        .map((p) => safe(() => moodFn(p.id, gameTime), MINOR_THRESHOLD));
      if (evaluateTownMoodSignal(moods, MINOR_THRESHOLD)) {
        seed = pickDirectorSeed(seeds, usedIds, seedNum);
        if (seed) triggerReason = "town_mood";
      }
    }

    // ---- WX-DIR-REQ-001/002: original drama-low-for-2-days path ----
    if (!seed) {
      const fromDay = gameTime.day - 2;
      const toDay = gameTime.day - 1;
      const recentEvents = eventStore.getEventsByTimeRange(
        { day: fromDay, tick: 0 },
        { day: toDay, tick: Number.MAX_SAFE_INTEGER },
      );
      const avgDrama = averageDramaScorePerEvent(recentEvents);
      if (avgDrama < DRAMA_LOW_THRESHOLD) {
        seed = pickDirectorSeed(seeds, usedIds, seedNum);
        if (seed) triggerReason = "drama";
      }
    }

    if (!seed || !triggerReason) return NOT_TRIGGERED;

    // Resolve scope → location tag for the event (mirrors god/broadcast's scope handling).
    let location = "global";
    if (seed.scope === "map") {
      const populatedMaps = distinctPopulatedMaps(characterManager);
      if (populatedMaps.length > 0) {
        const idx = Math.abs(hashString(`${worldName}|director-map|${gameTime.day}`)) % populatedMaps.length;
        location = populatedMaps[idx];
      }
      // No populated maps found (single-map / no mapId world) → degrade to "global".
    }

    // WX-DIR-REQ-003 — relationship-themed seeds carry {a}/{b} template placeholders. Resolve
    // to real character names once here; a/bName are undefined when there's no relationship
    // pair involved (town_mood/drama paths), in which case fillRelationshipTemplate below is a
    // no-op (nothing to replace, seed text never contains literal "{a}"/"{b}" otherwise).
    const aName = relationshipPair
      ? safe(() => characterManager.getProfile(relationshipPair!.aId).name, relationshipPair.aId)
      : undefined;
    const bName = relationshipPair
      ? safe(() => characterManager.getProfile(relationshipPair!.bId).name, relationshipPair.bId)
      : undefined;
    const fillTemplate = (text: string): string =>
      relationshipPair && aName && bName ? fillRelationshipTemplate(text, aName, bName) : text;

    let description = fillTemplate(seed.broadcast);
    if (params.polishClient) {
      try {
        const polished = await params.polishClient.polish(seed);
        if (typeof polished === "string" && polished.trim().length > 0) {
          description = fillTemplate(polished.trim());
        }
      } catch {
        /* polish failure → keep the template description (already filled above) */
      }
    }

    const event: SimulationEvent = {
      id: generateId(),
      gameDay: gameTime.day,
      gameTick: gameTime.tick,
      type: "event_triggered",
      location,
      data: {
        description,
        source: "director",
        seedId: seed.id,
        triggerReason,
        ...(relationshipPair ? { relatedCharacterIds: [relationshipPair.aId, relationshipPair.bId] } : {}),
      },
      tags: ["director", "seeded_event", ...seed.tags],
    };
    eventStore.appendEvent(event);

    let memoriesWritten = 0;
    if (seed.memoryInjections && seed.memoryInjections.length > 0) {
      // Relationship-themed seeds target the two involved parties specifically (a town-wide
      // broadcast of "so-and-so is feuding" doesn't make sense as everyone's own memory); other
      // seeds keep the existing town-wide (optionally role/map-filtered) broadcast behavior.
      const profiles = relationshipPair
        ? characterManager
            .getAllProfiles()
            .filter((p) => p.id === relationshipPair!.aId || p.id === relationshipPair!.bId)
        : characterManager.getAllProfiles();
      for (const injection of seed.memoryInjections) {
        for (const profile of profiles) {
          if (!relationshipPair && seed.scope === "map" && location !== "global") {
            const mapId = safe(() => characterManager.getState(profile.id).mapId ?? null, null);
            if ((mapId ?? null) !== location) continue;
          }
          if (
            injection.targetRoleKeyword &&
            !(profile.role ?? "").includes(injection.targetRoleKeyword)
          ) {
            continue;
          }
          try {
            characterManager.memoryManager.addMemory({
              characterId: profile.id,
              type: "observation",
              content: fillTemplate(injection.content),
              gameTime,
              importance: injection.importance,
              emotionalValence: 0,
              emotionalIntensity: 2,
              tags: ["director"],
            });
            memoriesWritten++;
          } catch {
            /* one NPC's memory write failing must not abort the rest */
          }
        }
      }
    }

    writeUsedSeeds(worldManager, [...usedRecords, { seedId: seed.id, day: gameTime.day }]);

    return { triggered: true, seedId: seed.id, triggerReason, event, memoriesWritten };
  } catch {
    return NOT_TRIGGERED;
  }
}

/** Distinct mapIds that currently have at least one character (used for "map" scope selection). */
function distinctPopulatedMaps(characterManager: CharacterManager): string[] {
  const mapIds = new Set<string>();
  for (const profile of characterManager.getAllProfiles()) {
    try {
      const mapId = characterManager.getState(profile.id).mapId;
      if (mapId) mapIds.add(mapId);
    } catch {
      /* skip unreadable state */
    }
  }
  return [...mapIds].sort();
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}
