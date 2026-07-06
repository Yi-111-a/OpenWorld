// server/src/simulation/mental-break.ts
// WX-MOOD-REQ-002（spec/031 §4，重度阈值）—— mood 跌破 extreme 阈值时的一次性"精神崩溃"
// （柔性版、非暴力后果）：确定性阈值判断触发，直接调用 eventStore.appendEvent +
// memoryManager.addMemory（MIRRORS simulation/director.ts's "calls the SAME underlying
// primitives the broadcast handler calls" pattern — NOT modifying director.ts itself, this is
// a parallel module for a different trigger condition (mood, not drama-score MTB)).
//
// LLM 只负责（未来可选）把这次"当众爆发"写成更贴题的台词/文案；本轮触发判断 + 台词均是
// 确定性代码（WX-SEC-REQ-001 — LLM 永不直接改权威状态，触发与否/触发哪一类不由 LLM 决定）。
// 本轮未接入真实 LLM 润色——outburst 文案是一句确定性占位句（简化版，见下方说明），一个
// 真实 LLM 生成版本是 nice-to-have，不是本轮必需项。
//
// Never throws; a failure anywhere degrades to { triggered: false } so a tick/call site is
// never broken by a mental-break failure.

import type { GameTime, SimulationEvent } from "../types/index.js";
import type { WorldManager } from "../core/world-manager.js";
import type { CharacterManager } from "../core/character-manager.js";
import * as eventStore from "../store/event-store.js";
import { generateId } from "../utils/id-generator.js";

/**
 * Cooldown window (game days) — a character may not re-trigger a mental break within this many
 * game days of their last one. Simpler than director.ts's per-SEED-id cooldown (which tracks a
 * pool of seed ids with individual last-used days): here there's only ONE event kind per
 * character, so a single "last triggered day" per character id is sufficient — no need for the
 * seed-pool bookkeeping director.ts does for choosing among multiple distinct seed events.
 */
export const MENTAL_BREAK_COOLDOWN_DAYS = 7;

/** Global-state key prefix holding each character's last-triggered game day (JSON number). */
const LAST_TRIGGERED_KEY_PREFIX = "mental_break:last_triggered:";

function lastTriggeredKey(characterId: string): string {
  return `${LAST_TRIGGERED_KEY_PREFIX}${characterId}`;
}

function readLastTriggeredDay(worldManager: WorldManager, characterId: string): number | null {
  try {
    const raw = worldManager.getGlobal(lastTriggeredKey(characterId));
    if (!raw) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeLastTriggeredDay(
  worldManager: WorldManager,
  characterId: string,
  day: number,
): void {
  try {
    worldManager.setGlobal(lastTriggeredKey(characterId), String(day));
  } catch {
    /* best-effort persistence only; a failed write just means the cooldown resets */
  }
}

/**
 * WX-MOOD-REQ-002 — deterministic placeholder outburst text (simplified; a real LLM-generated
 * version is a nice-to-have for a future round, not required this round). Purely a function of
 * the character's name — no wall-clock/randomness.
 */
export function buildOutburstContent(characterName: string): string {
  return `${characterName}突然情绪失控，在众人面前大发脾气，随后独自离开了。`;
}

export interface MaybeTriggerMentalBreakParams {
  worldManager: WorldManager;
  characterManager: CharacterManager;
  characterId: string;
  /** Current mood value (already computed by the caller, e.g. moodForCharacter). */
  mood: number;
  /** The `extreme` threshold from `core/mood.ts#effectiveThresholds` (caller-computed). */
  extremeThreshold: number;
  gameTime: GameTime;
  /** Location tag for the event/memory (mirrors director.ts's location handling). */
  location: string;
}

export interface MaybeTriggerMentalBreakResult {
  triggered: boolean;
  event?: SimulationEvent;
}

const NOT_TRIGGERED: MaybeTriggerMentalBreakResult = { triggered: false };

/**
 * WX-MOOD-REQ-002 — the gated trigger. When `mood < extremeThreshold` AND the character is not
 * within `MENTAL_BREAK_COOLDOWN_DAYS` of their last trigger, appends a `mental_break_triggered`
 * event + a memory recording the public outburst, and records the cooldown. Never throws.
 */
export function maybeTriggerMentalBreak(
  params: MaybeTriggerMentalBreakParams,
): MaybeTriggerMentalBreakResult {
  try {
    const { worldManager, characterManager, characterId, mood, extremeThreshold, gameTime, location } =
      params;

    if (mood >= extremeThreshold) return NOT_TRIGGERED;

    const lastDay = readLastTriggeredDay(worldManager, characterId);
    if (lastDay !== null && gameTime.day - lastDay < MENTAL_BREAK_COOLDOWN_DAYS) {
      return NOT_TRIGGERED;
    }

    const profile = characterManager.getProfile(characterId);
    const content = buildOutburstContent(profile?.name ?? characterId);

    const event: SimulationEvent = {
      id: generateId(),
      gameDay: gameTime.day,
      gameTick: gameTime.tick,
      type: "mental_break_triggered",
      actorId: characterId,
      location,
      data: {
        characterId,
        mood,
        extremeThreshold,
        description: content,
      },
      tags: ["mood", "mental_break"],
    };
    eventStore.appendEvent(event);

    try {
      characterManager.memoryManager.addMemory({
        characterId,
        type: "experience",
        content,
        gameTime,
        importance: 8,
        emotionalValence: -1,
        emotionalIntensity: 8,
        relatedLocation: location,
        tags: ["mood", "mental_break"],
      });
    } catch {
      /* memory write failing must not roll back the already-appended event */
    }

    writeLastTriggeredDay(worldManager, characterId, gameTime.day);

    return { triggered: true, event };
  } catch {
    return NOT_TRIGGERED;
  }
}
