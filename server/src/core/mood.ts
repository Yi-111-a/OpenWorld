// server/src/core/mood.ts
// WX-MOOD-REQ-001（spec/031 §4）—— 情绪值(Mood)：由既有记忆的情绪字段聚合而成，不新建 Thought
// 表/新领域概念。镜像 core/relationship.ts 的风格：零 IO、零 LLM、零挂钟/随机，只做确定性数学。
//
// 关键复用：MemoryEntry 已有 emotionalValence（正负号）+ emotionalIntensity（幅度）+ gameTick，
// 三者天生就是"会衰减的情绪信号"，聚合即得 mood，不需要另起炉灶。
//
// 注意：不要用 decayFactor —— 它现有语义是"反思压缩后的可信度权重"（见
// simulation-engine.ts:1238 反思时打 0.3 折），与"情绪随时间衰减"语义不同，混用会产生
// 难以察觉的隐藏耦合 bug（spec/031 §4 明确点名）。

import type { MemoryEntry } from "../types/character.js";
import type { GameTime } from "../types/world.js";
import { getMemoriesByCharacter } from "../store/memory-store.js";
import { absoluteTick, getTicksPerScene } from "../utils/time-helpers.js";

/** 中性基线（无相关记忆/记忆全部出窗口时的 mood 值）。 */
export const MOOD_BASELINE = 50;
export const MOOD_MIN = 0;
export const MOOD_MAX = 100;

/**
 * Mood 只聚合"最近 N 天"内的记忆情绪信号。按天表达，不按固定 tick 数——本项目每天 tick 数
 * 随世界 scene 配置可变（见 core/needs.ts 头部注释同一惯例），调用方用
 * `MOOD_MEMORY_WINDOW_DAYS * ticksPerDay` 换算成 `windowTicks` 后传入 `moodOf`。
 */
export const MOOD_MEMORY_WINDOW_DAYS = 2;

function clampMood(v: number): number {
  return Math.max(MOOD_MIN, Math.min(MOOD_MAX, v));
}

/**
 * WX-MOOD-REQ-001 — 纯函数：由记忆的情绪字段聚合出当前 mood 值。
 *
 * - `windowTicks` 由调用方算出（`MOOD_MEMORY_WINDOW_DAYS * ticksPerDay`，ticksPerDay 来自
 *   既有 `getTicksPerScene`）后传入；本函数自己不碰任何 scene 配置（镜像
 *   `needs.ts#staminaDecayPerTick(ticksPerDay)` 的传参方式，ticksPerDay/windowTicks 均为
 *   调用方职责，不在纯函数内部硬编码或反向推导）。
 * - 过滤条件：`currentTick - m.gameTick <= windowTicks` 且 `m.emotionalValence !== 0`
 *   （valence 为 0 的记忆对情绪无方向性贡献，直接排除，不参与加权求和）。
 * - 权重：线性随年龄衰减，`weight = 1 - (currentTick - m.gameTick) / windowTicks`
 *   （越新权重越接近 1，超窗口权重视为 0——已被上面的过滤条件排除，不会出现负权重）。
 * - 结果：`MOOD_BASELINE + Σ(emotionalValence * emotionalIntensity * weight)`，钳制到
 *   `[MOOD_MIN, MOOD_MAX]`。
 *
 * `thresholdModifierSum`（多个 trait 的 moodThresholdModifier 之和）本函数只接受、不使用——
 * 该参数是为 WX-MOOD-REQ-002（阈值判定，本轮不实现）预留的签名位，避免未来消费方需要改签名。
 * 阈值修正只该改"多低算崩溃"，不该改"情绪值多少"，两者混在一起会让单测无法独立断言
 * （spec/031 §4 明确要求分离）。
 */
export function moodOf(
  memories: MemoryEntry[],
  currentTick: number,
  windowTicks: number,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- WX-MOOD-REQ-002 预留参数，本轮不消费，见上方注释。
  thresholdModifierSum: number,
): number {
  if (windowTicks <= 0) return clampMood(MOOD_BASELINE);

  let sum = 0;
  for (const m of memories) {
    if (m.emotionalValence === 0) continue;
    const age = currentTick - m.gameTick;
    if (age > windowTicks) continue;
    const weight = 1 - age / windowTicks;
    sum += m.emotionalValence * m.emotionalIntensity * weight;
  }

  return clampMood(MOOD_BASELINE + sum);
}

/* ------------------------------------------------------------------------------------------ *
 * 调用方包装：从既有 store 取角色记忆 + 换算 windowTicks，再喂给纯函数 moodOf。
 * 本节以下涉及 IO（读库/读 scene 配置），不属于上面的纯函数——保持 moodOf 本身零 IO、可脱库
 * 单测（spec/031 §4 明确要求）。
 * ------------------------------------------------------------------------------------------ */

/**
 * WX-MOOD-REQ-001 — 便捷包装：给定角色 id + 当前游戏时间 + 一天的 tick 数，取该角色记忆并算出
 * 当前 mood。`ticksPerDay` 由调用方传入（镜像既有 `staminaDecayPerTick(ticksPerDay)` 的传参
 * 方式），未传时用既有 `getTicksPerScene()` 作为现实默认值（该 helper 已在
 * `agent-brain/planning-step.ts`/`services/needs-ai.ts` 等多处作为"一天多少 tick"的标准来源）。
 *
 * `MemoryEntry.gameTick` 是**场景内相对 tick**（每天从 0 重新计数，与 `gameDay` 成对存在，
 * 见 `core/memory-manager.ts#computeScore` 同一惯例），故这里用既有 `absoluteTick({day,tick})`
 * 把每条记忆、以及 `currentTime` 本身都换算成可跨天比较的绝对 tick，再传给 `moodOf`
 * ——`moodOf` 收到的 `currentTick`/`m.gameTick` 因此都已经是绝对 tick 口径，窗口比较才有意义。
 *
 * `thresholdModifierSum` 本轮（WX-MOOD-REQ-001）尚无消费方，调用方未传时默认 0，原样透传给
 * `moodOf`（`moodOf` 本身不使用这个值，见上方注释）。
 */
export function moodForCharacter(
  characterId: string,
  currentTime: GameTime,
  ticksPerDay: number = getTicksPerScene(),
  thresholdModifierSum: number = 0,
): number {
  const memories = getMemoriesByCharacter(characterId);
  const currentTick = absoluteTick(currentTime);
  const windowTicks = MOOD_MEMORY_WINDOW_DAYS * Math.max(1, ticksPerDay);

  // moodOf 期望 currentTick/m.gameTick 同口径（绝对 tick）；MemoryEntry.gameTick 是场景内相对
  // tick，这里先换算成绝对 tick 再喂给纯函数，调用方职责，moodOf 本身不做这一步换算。
  const withAbsoluteTick = memories.map((m) => ({
    ...m,
    gameTick: absoluteTick({ day: m.gameDay, tick: m.gameTick }),
  }));

  return moodOf(withAbsoluteTick, currentTick, windowTicks, thresholdModifierSum);
}

/* ------------------------------------------------------------------------------------------ *
 * WX-MOOD-REQ-002（spec/031 §4）—— 阈值判定：情绪值跌破阈值触发柔性版"精神崩溃"三档行为后果。
 * 阈值常数是起点默认值（用户已明确"先做出能跑的版本，数字以后再调"），不是最终锁定值。
 * ------------------------------------------------------------------------------------------ */

/** 轻度阈值起点默认值（镜像 RimWorld 的 35/20/5 三级比例关系）。 */
export const MINOR_THRESHOLD = 35;
/** 中度阈值起点默认值——`major = minor * 4/7` 联动算出，不独立使用；导出供参考/文档用途。 */
export const MAJOR_THRESHOLD = 20;
/** 重度阈值起点默认值——`extreme = minor * 1/7` 联动算出，不独立使用；导出供参考/文档用途。 */
export const EXTREME_THRESHOLD = 5;

/** minor 阈值钳制的安全区间，防止极端 trait 组合把阈值顶到离谱位置。 */
const MINOR_CLAMP_MIN = 20;
const MINOR_CLAMP_MAX = 50;

export interface MoodThresholds {
  minor: number;
  major: number;
  extreme: number;
}

/**
 * WX-MOOD-REQ-002 — 纯函数：由多个 trait 的 `moodThresholdModifier` 之和算出该角色的有效阈值。
 * `minor = clamp(MINOR_THRESHOLD + thresholdModifierSum, 20, 50)`；`major`/`extreme` 按固定比例
 * `4/7`、`1/7` 联动算出（不各自独立偏移），钳制只作用于 minor，major/extreme 是 minor 的派生值，
 * 因此天然落在合理范围内，不需要单独钳制。
 */
export function effectiveThresholds(thresholdModifierSum: number): MoodThresholds {
  const minor = Math.max(
    MINOR_CLAMP_MIN,
    Math.min(MINOR_CLAMP_MAX, MINOR_THRESHOLD + thresholdModifierSum),
  );
  return {
    minor,
    major: (minor * 4) / 7,
    extreme: (minor * 1) / 7,
  };
}
