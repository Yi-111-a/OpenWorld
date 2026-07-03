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
import { DIRECTOR_SEEDS, pickDirectorSeed, hashString, type DirectorSeedEvent } from "./director-seeds.js";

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
}

export interface MaybeDirectResult {
  triggered: boolean;
  seedId?: string;
  event?: SimulationEvent;
  memoriesWritten: number;
}

const NOT_TRIGGERED: MaybeDirectResult = { triggered: false, memoriesWritten: 0 };

/**
 * WX-DIR-REQ-001/002 — the gated trigger. Reads the last 2 game days' events, and if the
 * average dramScore is below DRAMA_LOW_THRESHOLD, seed-injects one narrative event (+ optional
 * per-role memories), respecting a 7-game-day no-repeat cooldown per seed id. Pure with respect
 * to RNG (all selection is FNV1a-hash-seeded from worldName+day, never Math.random/wall-clock).
 */
export async function maybeDirect(params: MaybeDirectParams): Promise<MaybeDirectResult> {
  if (!isDirectorEnabled()) return NOT_TRIGGERED;

  try {
    const { worldManager, characterManager, gameTime } = params;
    // Not enough history yet (day 0/1) — treat as "insufficient data", never trigger.
    if (gameTime.day < 2) return NOT_TRIGGERED;

    const fromDay = gameTime.day - 2;
    const toDay = gameTime.day - 1;
    const recentEvents = eventStore.getEventsByTimeRange(
      { day: fromDay, tick: 0 },
      { day: toDay, tick: Number.MAX_SAFE_INTEGER },
    );
    const avgDrama = averageDramaScorePerEvent(recentEvents);
    if (avgDrama >= DRAMA_LOW_THRESHOLD) return NOT_TRIGGERED;

    const seeds = params.seeds ?? DIRECTOR_SEEDS;
    const usedRecords = readUsedSeeds(worldManager).filter(
      (r) => r.day >= gameTime.day - DIRECTOR_COOLDOWN_DAYS,
    );
    const usedIds = usedRecords.map((r) => r.seedId);

    const worldName = safe(() => worldManager.getWorldName(), "world");
    const seedNum = hashString(`${worldName}|director|${gameTime.day}`) | 0;
    const seed = pickDirectorSeed(seeds, usedIds, seedNum);
    if (!seed) return NOT_TRIGGERED;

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

    let description = seed.broadcast;
    if (params.polishClient) {
      try {
        const polished = await params.polishClient.polish(seed);
        if (typeof polished === "string" && polished.trim().length > 0) {
          description = polished.trim();
        }
      } catch {
        /* polish failure → keep the template description */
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
      },
      tags: ["director", "seeded_event", ...seed.tags],
    };
    eventStore.appendEvent(event);

    let memoriesWritten = 0;
    if (seed.memoryInjections && seed.memoryInjections.length > 0) {
      const profiles = characterManager.getAllProfiles();
      for (const injection of seed.memoryInjections) {
        for (const profile of profiles) {
          if (seed.scope === "map" && location !== "global") {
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
              content: injection.content,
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

    return { triggered: true, seedId: seed.id, event, memoriesWritten };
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
