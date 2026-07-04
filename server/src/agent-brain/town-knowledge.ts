// server/src/agent-brain/town-knowledge.ts
//
// WX-LOC-REQ-005 (spec/025 §5) — one-time "town common sense" memory seeding orchestration.
// Mirrors the `ensureSeeded` module-level-cache pattern used by
// server/src/api/routes/relationships.ts (per-worldDir cache, idempotent, cheap after the first
// hit) — but per-CHARACTER dedup is additionally enforced inside
// core/locations.ts#seedTownCommonSense itself (by relatedLocation + tag), so even if this
// orchestration layer's cache were bypassed (e.g. a second bootstrap in the same process),
// memories are never duplicated.
//
// Only ever invoked from the WX_AGENT_BRAIN-gated planning path (ensureDailyPlan) — gate off
// means this module is never reached, so the baseline byte-identical red line holds
// automatically (same reasoning as planning-step.ts's own header comment).

import type { GameTime } from "../types/index.js";
import type { CharacterManager } from "../core/character-manager.js";
import type { WorldManager } from "../core/world-manager.js";
import { loadLocationCards, seedTownCommonSense, type LocationCard } from "../core/locations.js";
import { isPixelWalkable } from "../api/walkability.js";

const DEBUG = process.env.WX_BRAIN_DEBUG === "1";
function debug(...args: unknown[]): void {
  if (DEBUG) console.debug("[TownKnowledge]", ...args);
}

/** Per-worldDir cache of loaded+validated location cards (loaded once, reused across NPCs/ticks). */
let cardsCacheWorldDir: string | undefined;
let cardsCache: LocationCard[] = [];

/** Per-worldDir "already attempted seeding for these characterIds" cache (belt + suspenders on
 * top of the per-character memory-tag dedup inside seedTownCommonSense itself). */
let seededWorldDir: string | undefined;
const seededCharacterIds = new Set<string>();

/**
 * WX-LOC-REQ-006 — load (+ cache, per worldDir) the world's validated location cards. Exported
 * so other planning-layer callers (e.g. emitPlanSegmentEvents' location-name lookup) can reuse
 * the same cache instead of re-reading + re-validating locations.json on every call.
 */
export function cardsFor(worldDir: string, wm: WorldManager): LocationCard[] {
  if (cardsCacheWorldDir === worldDir) return cardsCache;
  try {
    const view = wm.getMultiMapView();
    const knownMapIds = new Set(view.maps.map((m) => m.id));
    const isWalkable = (x: number, y: number, mapId: string): boolean => {
      const mapConfig = wm.getMapById(mapId);
      const worldSize = (mapConfig?.worldSize ?? wm.getWorldSize() ?? null) as never;
      const gridPath = mapConfig?.assets?.walkableGrid;
      return isPixelWalkable(x, y, worldSize, gridPath);
    };
    // loadLocationCards' `isWalkable` hook is (x,y) => boolean (map-agnostic, since it doesn't
    // know which map a coordinate belongs to). We validate mapId membership there, then do a
    // second per-card pass here (each card DOES know its own mapId) for the walkability check —
    // equivalent outcome (invalid cards dropped, never thrown), just split across two passes.
    cardsCache = loadLocationCards(worldDir, { knownMapIds }).filter((c) => {
      try {
        return isWalkable(c.x, c.y, c.mapId);
      } catch {
        return false;
      }
    });
    cardsCacheWorldDir = worldDir;
  } catch (err) {
    debug("cardsFor failed (using []):", (err as Error)?.message ?? err);
    cardsCache = [];
    cardsCacheWorldDir = worldDir;
  }
  return cardsCache;
}

/**
 * WX-LOC-REQ-005 — ensure `characterId` has its one-time town-common-sense memories seeded.
 * No-op (cheap) on repeat calls for the same (worldDir, characterId). Never throws.
 */
export function ensureTownCommonSenseSeeded(
  characterId: string,
  cm: CharacterManager,
  wm: WorldManager,
  worldDir: string | null | undefined,
  time: GameTime,
): void {
  if (!worldDir) return;
  try {
    if (seededWorldDir !== worldDir) {
      seededWorldDir = worldDir;
      seededCharacterIds.clear();
    }
    if (seededCharacterIds.has(characterId)) return;

    const cards = cardsFor(worldDir, wm);
    if (cards.length === 0) {
      seededCharacterIds.add(characterId);
      return;
    }

    const profile = cm.getProfile(characterId) as { homePointId?: string | null };
    seedTownCommonSense(characterId, cards, cm.memoryManager, profile.homePointId ?? null, time);
    seededCharacterIds.add(characterId);
  } catch (err) {
    debug("ensureTownCommonSenseSeeded failed (skipped):", (err as Error)?.message ?? err);
  }
}

/** Test-only reset of the module-level caches (mirrors other __reset*ForTests helpers). */
export function __resetTownKnowledgeCacheForTests(): void {
  cardsCacheWorldDir = undefined;
  cardsCache = [];
  seededWorldDir = undefined;
  seededCharacterIds.clear();
}
