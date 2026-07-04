// server/src/core/locations.ts
//
// WX-LOC-REQ-001 — 活小镇地点语义卡：数据契约 + 加载器 + 查询纯函数。
//
// A LocationCard gives a mainAreaPoint (or a brand-new point) a human-readable identity: what
// it's called, what kind of place it is, what it's FOR, who (if anyone) owns it, and when it's
// open. This is pure, read-only configuration data — no DB, no LLM, no wall-clock. The loader
// degrades gracefully everywhere (missing file → [], malformed entries → skipped individually,
// never throws) so existing worlds without a locations.json are completely unaffected
// (WX-LOC-REQ-001 backward compatibility red line).
//
// `resolveLocationCardAt` is the ONLY read hook meant for future consumption by the dialogue /
// prompt-building layer (a different agent's territory, spec/025 §"接缝说明") — this module
// only exports it and guarantees its correctness via tests, it does not wire it anywhere.
//
// Spec: spec/025.

import fs from "node:fs";
import path from "node:path";
import type { GameTime } from "../types/index.js";
import * as memoryStore from "../store/memory-store.js";

/** Minimal facade for what seedTownCommonSense needs from MemoryManager (avoids a hard import
 * cycle risk and keeps this function trivially fakeable in unit tests). */
export interface MemorySeeder {
  addMemory(params: {
    characterId: string;
    type: "observation";
    content: string;
    gameTime: GameTime;
    importance: number;
    emotionalValence: number;
    emotionalIntensity: number;
    relatedLocation?: string;
    tags?: string[];
  }): unknown;
}

/** The five planning periods (mirrors agent-brain/planning/types.ts Period, kept decoupled so
 * this module has zero dependency on the planning layer — locations.ts is a pure core/ module). */
export type LocationPeriod = "morning" | "midday" | "afternoon" | "evening" | "night";

const VALID_PERIODS: ReadonlySet<string> = new Set([
  "morning",
  "midday",
  "afternoon",
  "evening",
  "night",
]);

/** The recognised location kinds. Anything else on disk is coerced to "street" (safe generic). */
export type LocationKind =
  | "bar"
  | "market"
  | "dock"
  | "shipyard"
  | "home"
  | "clinic"
  | "street"
  | "workshop"
  | "berth";

const VALID_KINDS: ReadonlySet<string> = new Set([
  "bar",
  "market",
  "dock",
  "shipyard",
  "home",
  "clinic",
  "street",
  "workshop",
  "berth",
]);

/** One semantic location card (WX-LOC-REQ-001). */
export interface LocationCard {
  id: string;
  name: string;
  kind: LocationKind;
  purpose: string;
  /** Owning NPC id; null/absent for public locations (market, street corner, ...). */
  owner?: string | null;
  /** Which planning periods this place is "open"/relevant during (subset of the 5 periods). */
  openHours: LocationPeriod[];
  mapId: string;
  x: number;
  y: number;
}

/** Facade for walkability checks the loader needs; kept minimal so it's easy to fake in tests. */
export type WalkableCheck = (x: number, y: number) => boolean;

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function normalizeOpenHours(raw: unknown): LocationPeriod[] {
  if (!Array.isArray(raw)) return [];
  const out: LocationPeriod[] = [];
  for (const v of raw) {
    if (typeof v === "string" && VALID_PERIODS.has(v)) out.push(v as LocationPeriod);
  }
  return out;
}

function normalizeKind(raw: unknown): LocationKind {
  if (typeof raw === "string" && VALID_KINDS.has(raw)) return raw as LocationKind;
  return "street";
}

/**
 * Structural normalisation of one raw JSON entry into a LocationCard, or null if it's missing
 * a required field. Does NOT check walkability / mapId membership — that's validateLocationCard,
 * kept separate so callers can validate against a live world facade independently of parsing.
 */
function normalizeLocationCard(raw: unknown): LocationCard | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isNonEmptyString(r.id)) return null;
  if (!isNonEmptyString(r.name)) return null;
  if (!isNonEmptyString(r.purpose)) return null;
  if (!isNonEmptyString(r.mapId)) return null;
  if (!isFiniteNumber(r.x) || !isFiniteNumber(r.y)) return null;

  const owner = typeof r.owner === "string" && r.owner.length > 0 ? r.owner : null;

  return {
    id: r.id,
    name: r.name,
    kind: normalizeKind(r.kind),
    purpose: r.purpose,
    owner,
    openHours: normalizeOpenHours(r.openHours),
    mapId: r.mapId,
    x: r.x,
    y: r.y,
  };
}

/**
 * WX-LOC-AC-001.4 — validate a card's coordinate against a live world: mapId must be known
 * (when `knownMapIds` is provided) and (x,y) must be walkable (when `isWalkable` is provided).
 * Both checks are optional so tests can validate structure only. Never throws.
 */
export function validateLocationCard(
  card: LocationCard,
  isWalkable?: WalkableCheck,
  knownMapIds?: ReadonlySet<string>,
): boolean {
  try {
    if (knownMapIds && !knownMapIds.has(card.mapId)) return false;
    if (isWalkable && !isWalkable(card.x, card.y)) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * WX-LOC-REQ-001 — load `<worldDir>/config/locations.json`. Missing file → []. Malformed JSON
 * (not parseable / not an array) → [] + console.warn. Individual malformed entries are skipped,
 * not fatal to the whole load. Optional walkability/mapId validation (mirrors validateLocationCard)
 * drops any structurally-valid-but-unreachable/unknown-map card, also non-fatal.
 */
export function loadLocationCards(
  worldDir: string,
  opts?: { isWalkable?: WalkableCheck; knownMapIds?: ReadonlySet<string> },
): LocationCard[] {
  try {
    const filePath = path.join(worldDir, "config", "locations.json");
    if (!fs.existsSync(filePath)) return [];

    const raw = fs.readFileSync(filePath, "utf-8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      console.warn(`[locations] failed to parse ${filePath}:`, (err as Error)?.message ?? err);
      return [];
    }
    if (!Array.isArray(parsed)) {
      console.warn(`[locations] ${filePath} is not a JSON array; ignoring`);
      return [];
    }

    const out: LocationCard[] = [];
    for (const entry of parsed) {
      const card = normalizeLocationCard(entry);
      if (!card) continue;
      if (!validateLocationCard(card, opts?.isWalkable, opts?.knownMapIds)) {
        console.warn(`[locations] dropping invalid card ${JSON.stringify(entry)}`);
        continue;
      }
      out.push(card);
    }
    return out;
  } catch (err) {
    console.warn("[locations] loadLocationCards failed (returning []):", (err as Error)?.message ?? err);
    return [];
  }
}

/**
 * WX-LOC-AC-001.6 — find the nearest location card to (x,y) on `mapId`, within `radiusPx`.
 * Ties (equal distance) broken by ascending `id` (deterministic). No match → null. Pure,
 * never throws. This is the read hook the dialogue/prompt-building layer may consume later
 * (spec/025 "接缝说明") — this module only guarantees its correctness.
 */
export function resolveLocationCardAt(
  cards: LocationCard[],
  mapId: string,
  x: number,
  y: number,
  radiusPx: number,
): LocationCard | null {
  let best: LocationCard | null = null;
  let bestDist = Infinity;
  for (const card of cards) {
    if (card.mapId !== mapId) continue;
    const dist = Math.hypot(card.x - x, card.y - y);
    if (dist > radiusPx) continue;
    if (
      dist < bestDist ||
      (dist === bestDist && best !== null && card.id < best.id)
    ) {
      best = card;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * WX-LOC-REQ-006 (spec/025 §6) — find a location card whose (mapId,x,y) EXACTLY matches
 * (integer-pixel equality, no radius/distance tolerance — deliberately stricter than
 * resolveLocationCardAt, since plan-segment coordinates are pre-resolved to a specific point and
 * we want an exact naming match, not "closest within some radius"). Ties (shouldn't occur for
 * well-formed data, but kept deterministic anyway) broken by ascending `id`. No match → null.
 * Pure, never throws.
 */
export function locationCardAtExact(
  cards: LocationCard[],
  mapId: string | null | undefined,
  x: number | null | undefined,
  y: number | null | undefined,
): LocationCard | null {
  if (!mapId || x === null || x === undefined || y === null || y === undefined) return null;
  let best: LocationCard | null = null;
  for (const card of cards) {
    if (card.mapId !== mapId || card.x !== x || card.y !== y) continue;
    if (!best || card.id < best.id) best = card;
  }
  return best;
}

/** WX-LOC-REQ-001 — all cards owned by `npcId`, preserving input order. Pure. */
export function locationsByOwner(cards: LocationCard[], npcId: string): LocationCard[] {
  return cards.filter((c) => c.owner === npcId);
}

/** WX-LOC-REQ-001 — all cards of `kind`, preserving input order. Pure. */
export function locationsByKind(cards: LocationCard[], kind: LocationKind): LocationCard[] {
  return cards.filter((c) => c.kind === kind);
}

/** Tag used to mark one-time "town common sense" seeded memories (WX-LOC-REQ-005). */
export const TOWN_COMMON_SENSE_TAG = "town_common_sense";

/**
 * Deterministic (non-LLM) template sentence for one location card's common-sense memory.
 * Exported for direct assertion in tests (WX-LOC-AC-005.1).
 */
export function townCommonSenseContent(card: LocationCard): string {
  return `【${card.name}】是${card.purpose}`;
}

/**
 * WX-LOC-REQ-005 — one-time "town common sense" memory seeding for one NPC: for every location
 * card that is NOT this NPC's own home, write a single `observation` memory (importance 3,
 * tag "town_common_sense", relatedLocation = card.id) UNLESS that NPC already has one for that
 * exact location (dedup by relatedLocation + tag, so re-invocation is a no-op). Deterministic
 * order (cards sorted by id) — zero LLM, zero wall-clock (gameTime is caller-supplied). Never
 * throws; a failed addMemory call is skipped, not fatal to the remaining cards. Returns the
 * number of memories actually written this call.
 */
export function seedTownCommonSense(
  characterId: string,
  cards: LocationCard[],
  memoryManager: MemorySeeder,
  homePointId: string | null | undefined,
  gameTime: GameTime,
): number {
  try {
    const targets = cards
      .filter((c) => c.id !== homePointId)
      .slice()
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (targets.length === 0) return 0;

    // Fast-path: fully seeded already (count-based short circuit, mirrors the task's dedup
    // intent). Still falls through to per-card precision below when counts don't obviously match
    // (e.g. the card set changed since first seeding), so correctness never depends on this
    // short-circuit alone.
    const already = safeCount(() => memoryStore.countMemoriesByTag(characterId, TOWN_COMMON_SENSE_TAG));
    if (already >= targets.length) return 0;

    const existingByLocation = safeExisting(characterId);

    let written = 0;
    for (const card of targets) {
      if (existingByLocation.has(card.id)) continue;
      try {
        memoryManager.addMemory({
          characterId,
          type: "observation",
          content: townCommonSenseContent(card),
          gameTime,
          importance: 3,
          emotionalValence: 0,
          emotionalIntensity: 0,
          relatedLocation: card.id,
          tags: [TOWN_COMMON_SENSE_TAG],
        });
        written++;
      } catch {
        // Skip this one card; seeding the rest still proceeds (never fatal).
      }
    }
    return written;
  } catch {
    return 0;
  }
}

function safeCount(fn: () => number): number {
  try {
    return fn();
  } catch {
    return 0;
  }
}

/** The set of location ids this NPC already has a town_common_sense memory for. */
function safeExisting(characterId: string): Set<string> {
  try {
    const memories = memoryStore.getMemoriesByCharacter(characterId);
    const out = new Set<string>();
    for (const m of memories) {
      if (m.tags.includes(TOWN_COMMON_SENSE_TAG) && m.relatedLocation) out.add(m.relatedLocation);
    }
    return out;
  } catch {
    return new Set();
  }
}
