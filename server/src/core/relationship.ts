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

/**
 * WX-REL-REQ-007（spec/031 §3）—— 对话冷却时长修正：供 `decision/fallback.ts` 的
 * `findConversationCandidate` 把 `PLAYER_CONVERSATION_COOLDOWN` 乘上这个系数，按双方关系
 * 浮动冷却时长，而非对所有配对一刀切。
 * 朋友/恋人 0.5（冷却减半，更容易重新搭话）、仇人 1.5（冷却拉长，更少主动碰面）、
 * 其余（陌生人/熟人/出生固定标签）1.0（不变，向后兼容默认值）。
 */
export function cooldownModifier(label: RelationshipLabel): number {
  switch (label) {
    case "朋友":
    case "恋人":
      return 0.5;
    case "仇人":
      return 1.5;
    default:
      return 1.0;
  }
}

/* ------------------------------------------------------------------------------------------ *
 * WX-EXP-REQ-003（spec/022）——「hearsay 获知好友被攻击 → 对施暴者 -15」纯规则。
 * 归属说明：spec/020 §1 规则表（对应方案 §4.3「目击好友被攻击(对施暴者) −15，走感知/八卦」）
 * 本期此前未实现；spec/022 以 WX-EXP-REQ-003 正式立项并在此落地。零 IO、零 LLM、零随机。
 * 消费编排在 relationship-listener.ts（扫描带攻击语义 tags 的 hearsay 记忆）。
 * ------------------------------------------------------------------------------------------ */

/** hearsay 获知好友被攻击时，听者对施暴者的好感 delta（方案 §4.3 表定值）。 */
export const HEARSAY_FRIEND_ATTACKED_AFFINITY_DELTA = -15;

/** 「好友」判定：听者对受害者的当前标签属于此集合才触发惩罚（朋友/恋人）。 */
export const HEARSAY_ATTACK_FRIEND_LABELS: readonly string[] = ["朋友", "恋人"];

/** 攻击语义 tag 前缀（机器可读溯源：施暴者/受害者 id 直接编码进记忆 tags）。 */
export const ATTACK_TAG_PREFIX = "attack:";
export const VICTIM_TAG_PREFIX = "victim:";

/**
 * 构造「被攻击」记忆的攻击语义 tags。确定性八卦兜底透传源记忆 tags（gossip.ts
 * FallbackHearsay.sourceTags），故受害者记忆带上这组 tags 后，传播出去的每一代
 * hearsay 都保留施暴者/受害者的机器可读标识。
 */
export function buildAttackMemoryTags(attackerId: string, victimId: string): string[] {
  return ["combat", `${ATTACK_TAG_PREFIX}${attackerId}`, `${VICTIM_TAG_PREFIX}${victimId}`];
}

/**
 * 从记忆 tags 解析攻击语义。两个前缀 tag 均存在且非空 → 返回 {attackerId, victimId}；
 * 否则 null（非攻击相关记忆）。同前缀出现多条时取第一条（确定性：按数组顺序）。
 */
export function parseAttackMemoryTags(
  tags: readonly string[],
): { attackerId: string; victimId: string } | null {
  const attackTag = tags.find((t) => t.startsWith(ATTACK_TAG_PREFIX));
  const victimTag = tags.find((t) => t.startsWith(VICTIM_TAG_PREFIX));
  if (!attackTag || !victimTag) return null;
  const attackerId = attackTag.slice(ATTACK_TAG_PREFIX.length);
  const victimId = victimTag.slice(VICTIM_TAG_PREFIX.length);
  if (!attackerId || !victimId) return null;
  return { attackerId, victimId };
}

export interface HearsayAttackPenaltyInput {
  /** 持有这条 hearsay 的角色（听者）。 */
  holderId: string;
  /** 施暴者（从 tags 解析）。 */
  attackerId: string;
  /** 受害者（从 tags 解析）。 */
  victimId: string;
  /** 听者对受害者的当前关系标签。 */
  holderToVictimLabel: RelationshipLabel;
}

/**
 * WX-EXP-REQ-003 — hearsay 攻击惩罚判定（纯函数）。
 * 触发条件（全部满足）：听者 ≠ 施暴者 ≠ 受害者（当事双方不经此规则——受害者本人已由
 * combat_attack 事件计 -40，施暴者不会因为听说自己打人而讨厌自己）、
 * 听者对受害者的标签 ∈ HEARSAY_ATTACK_FRIEND_LABELS（好友判定）。
 * 满足 → { affinity: -15, familiarity: 0 }（负向来源，不受每日封顶）；否则 null。
 */
export function resolveHearsayAttackPenalty(
  input: HearsayAttackPenaltyInput,
): RelationshipDelta | null {
  const { holderId, attackerId, victimId, holderToVictimLabel } = input;
  if (!holderId || !attackerId || !victimId) return null;
  if (holderId === attackerId || holderId === victimId || attackerId === victimId) return null;
  if (!HEARSAY_ATTACK_FRIEND_LABELS.includes(holderToVictimLabel)) return null;
  return { affinity: HEARSAY_FRIEND_ATTACKED_AFFINITY_DELTA, familiarity: 0 };
}
