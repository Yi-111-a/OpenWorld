// server/src/core/relationship.ts
// 活小镇第二步·关系系统纯领域规则（WX-REL-REQ-002 / spec/020 §1）。零 IO、零 LLM、零挂钟、零随机。
// 关系是 (fromId 对 toId) 的**有向两轴数值**：affinity 好感 [-100,100]、familiarity 熟识 [0,100] 只增。
// LLM 永不直接改关系数值：所有变化必须经此纯映射 + service 落库 + relationship_change 事件
// （守 WX-SEC-REQ-001）。本模块只做确定性数学。

import type { SimEventType } from "../types/simulation.js";

export const AFFINITY_MIN = -100;
export const AFFINITY_MAX = 100;
export const FAMILIARITY_MIN = 0;
export const FAMILIARITY_MAX = 100;

/** 每对每日正向累积封顶（方案 §4.3）。 */
export const DAILY_AFFINITY_CAP = 6;
export const DAILY_FAMILIARITY_CAP = 3;

/** 标签状态机阈值（含端点，见 spec/020 §1）。 */
export const FAMILIARITY_ACQUAINTANCE_AT = 10;
export const AFFINITY_FRIEND_AT = 40;
export const LOVER_MUTUAL_AFFINITY_AT = 75;
export const LOVER_FAMILIARITY_AT = 30;
export const AFFINITY_ENEMY_AT = -50;

export type RelationshipLabel =
  | "陌生人"
  | "熟人"
  | "朋友"
  | "恋人"
  | "仇人"
  | string; // 出生固定标签（superior/subordinate/family 等）不在此枚举中，允许任意字符串透传。

export interface RelationshipDelta {
  affinity: number;
  familiarity: number;
}

/**
 * WX-REL-REQ-002 — 事件类型（+可选 phase）→ 关系 delta（确定性映射，**不经 LLM**）。
 * `dialogue` 只在 phase==="complete" 时计分（逐轮 turn 事件不重复计）。
 * `combat_attack` 的方向性（仅 target 对 actor 计负分）由调用方（relationship-listener）决定，
 * 本函数只返回幅度。
 */
export function resolveRelationshipDelta(
  eventType: SimEventType | string,
  phase?: string,
): RelationshipDelta {
  switch (eventType) {
    case "dialogue":
      if (phase !== "complete") return { affinity: 0, familiarity: 0 };
      return { affinity: 2, familiarity: 1 };
    case "combat_attack":
      return { affinity: -40, familiarity: 2 };
    case "npc_goods_sold":
    case "npc_goods_bought":
      return { affinity: 1, familiarity: 0 };
    case "reconciliation": // 和解事件（预留：god/whisper 或未来命令可写 event_triggered 携带 reconciliationWith）
      return { affinity: 20, familiarity: 1 };
    default:
      return { affinity: 0, familiarity: 0 };
  }
}

/** 钳制好感到 [-100, 100] 的整数（向零截断小数）。 */
export function clampAffinity(score: number): number {
  const n = Math.trunc(score);
  if (n < AFFINITY_MIN) return AFFINITY_MIN;
  if (n > AFFINITY_MAX) return AFFINITY_MAX;
  return n;
}

/**
 * 钳制熟识到 [0, 100] 的整数，且**只增**：结果不得低于 `previous`（若提供）。
 * 防御式：即使调用方误传负 delta，熟识也不会倒退（只受钳顶影响）。
 */
export function clampFamiliarity(score: number, previous?: number): number {
  const n = Math.trunc(score);
  const floor = previous !== undefined ? Math.max(FAMILIARITY_MIN, Math.trunc(previous)) : FAMILIARITY_MIN;
  const clamped = Math.min(FAMILIARITY_MAX, Math.max(FAMILIARITY_MIN, n));
  return Math.max(floor, clamped);
}

/**
 * WX-REL-AC-002 — 每对每日正向累积封顶：把 `delta` 钳到「本日剩余额度」内再返回实际应用量。
 * 负值 delta（如 combat_attack 的 affinity -40）不受封顶约束，原样通过。
 * `used`/`cap` 均为非负整数；`used>=cap` 时正向 delta 应用量为 0。
 */
export function applyDailyCap(used: number, delta: number, cap: number): number {
  if (delta <= 0) return delta;
  const remaining = Math.max(0, cap - Math.max(0, used));
  return Math.min(delta, remaining);
}

export interface LabelStateInput {
  /** 当前标签（状态机的起点）。 */
  current: RelationshipLabel;
  /** fromId 对 toId 的好感（本方向）。 */
  affinity: number;
  /** fromId 对 toId 的熟识（本方向）。 */
  familiarity: number;
  /** 出生固定标签：true 时标签恒定，函数直接返回 current。 */
  isFixed: boolean;
  /** 恋人判定需要双向好感：toId 对 fromId 的好感（缺省视为不满足恋人条件）。 */
  mutualAffinity?: number;
}

/**
 * WX-REL-REQ-002 — 标签状态机（纯函数，按当前数值重新判定，不依赖调用顺序历史）。
 * 陌生人 →(familiarity>10)→ 熟人 →(affinity>40)→ 朋友 →(双向 affinity>=75 且 familiarity>=30)→ 恋人
 * 任意状态 affinity<=-50 → 仇人（优先级最高，覆盖朋友/恋人的降级路径）。
 * isFixed=true → 恒等于 current（数值仍可浮动，只是标签栏不变）。
 */
export function resolveRelationshipLabel(input: LabelStateInput): RelationshipLabel {
  const { current, affinity, familiarity, isFixed, mutualAffinity } = input;
  if (isFixed) return current;

  // 仇人优先级最高：任意状态好感触底立即判定仇人。
  if (affinity <= AFFINITY_ENEMY_AT) return "仇人";

  // 已是仇人但好感回升（如经和解 +20）→ 按当前数值重新过一遍上升路径，不直接跳恋人。
  const isLover =
    affinity >= AFFINITY_FRIEND_AT &&
    familiarity >= LOVER_FAMILIARITY_AT &&
    affinity >= LOVER_MUTUAL_AFFINITY_AT &&
    mutualAffinity !== undefined &&
    mutualAffinity >= LOVER_MUTUAL_AFFINITY_AT &&
    familiarity >= LOVER_FAMILIARITY_AT;
  if (isLover) return "恋人";

  if (affinity > AFFINITY_FRIEND_AT) return "朋友";
  if (familiarity > FAMILIARITY_ACQUAINTANCE_AT) return "熟人";
  return "陌生人";
}

/**
 * WX-REL-REQ-002 — 对话接受率修正（供未来对话门叠加到基础接受率 0.8 之上，本期只导出+单测）。
 * 朋友 +0.15、仇人 -0.6、恋人 +0.25，其余（陌生人/熟人/出生固定标签）0。
 */
export function dialogueAcceptModifier(label: RelationshipLabel): number {
  switch (label) {
    case "朋友":
      return 0.15;
    case "仇人":
      return -0.6;
    case "恋人":
      return 0.25;
    default:
      return 0;
  }
}

/**
 * WX-REL-REQ-002 — 物价修正（供未来经济模块叠加到既有声望调价 factor 之上，本期只导出+单测）。
 * 仇人 +0.3（涨价 30%），其余 0。
 */
export function priceModifier(label: RelationshipLabel): number {
  return label === "仇人" ? 0.3 : 0;
}
