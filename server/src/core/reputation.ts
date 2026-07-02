// server/src/core/reputation.ts
// 声望系统纯领域规则（Phase 8 / WX-REP-REQ-001/004/005）。零 IO、零 LLM、可单测。
// 声望是 (holderId 对 towardId) 的**有向整数分值**，缺省 0（陌生=中性）。
// LLM 永不直接改权威声望：所有声望变化必须经此纯映射 + service 落库 + reputation_changed 事件
// （守 WX-SEC-REQ-001）。本模块只做确定性数学，不接触任何挂钟/随机/数据库。

import type { SimEventType } from "../types/simulation.js";

export const REPUTATION_MIN = -100;
export const REPUTATION_MAX = 100;

/** 层级阈值（含端点）。score≥FRIENDLY→friendly；score≤WARY→wary；其余 neutral。 */
export const TIER_FRIENDLY_AT = 25;
export const TIER_WARY_AT = -25;

/** 价格调节：每 1 点声望改变 0.4% 单价，factor 钳于 [0.6, 1.4]。 */
export const PRICE_PER_POINT = 0.004;
export const PRICE_FACTOR_MIN = 0.6;
export const PRICE_FACTOR_MAX = 1.4;

export type ReputationTier = "friendly" | "neutral" | "wary";

/**
 * WX-REP-REQ-001 / WX-REP-REQ-007 — 事件类型 → 声望 delta（确定性映射，**不经 LLM**）。
 * 正向来源：完成委托（最强）、向 NPC 购买、把物品卖给 NPC。
 * 负向来源（Phase 15）：攻击（受害者对攻击者 -20）、放弃委托（委托人对放弃者 -5）。
 */
export function resolveReputationDelta(eventType: SimEventType | string): number {
  switch (eventType) {
    case "quest_completed":
      return 15;
    case "npc_goods_sold": // 玩家向 NPC 购买（NPC 赚到钱）
      return 3;
    case "npc_goods_bought": // 玩家把物品卖给 NPC
      return 1;
    case "combat_attack": // WX-REP-REQ-007 受害者对攻击者
      return -20;
    case "quest_abandoned": // WX-REP-REQ-007 委托人对放弃者
      return -5;
    default:
      return 0;
  }
}

/** 钳制声望到 [-100, 100] 的**整数**（向零截断小数）。 */
export function clampReputation(score: number): number {
  const n = Math.trunc(score);
  if (n < REPUTATION_MIN) return REPUTATION_MIN;
  if (n > REPUTATION_MAX) return REPUTATION_MAX;
  return n;
}

/** WX-REP-REQ-005 — 声望层级（友好/中立/戒备）。 */
export function reputationTier(score: number): ReputationTier {
  if (score >= TIER_FRIENDLY_AT) return "friendly";
  if (score <= TIER_WARY_AT) return "wary";
  return "neutral";
}

/** 固定中文标签（对外展示用，确定性，不经 LLM）。 */
export function reputationLabel(tier: ReputationTier): string {
  switch (tier) {
    case "friendly":
      return "友好";
    case "wary":
      return "戒备";
    default:
      return "中立";
  }
}

/** 戒备（声望过低）→ 委托门控拒绝帮你。 */
export function isWary(score: number): boolean {
  return reputationTier(score) === "wary";
}

/**
 * WX-REP-REQ-004 — 按 (seller 对 buyer) 的声望调整单价。
 * factor = clamp(1 - score*0.004, 0.6, 1.4)；effective = max(1, round(base*factor))。
 * 性质：score=0 → 恒等于 base（Phase 3 行为逐字不变）；score 越大单价单调不增；有界整数 ≥1。
 */
export function adjustUnitPrice(basePrice: number, score: number): number {
  const rawFactor = 1 - score * PRICE_PER_POINT;
  const factor = Math.min(PRICE_FACTOR_MAX, Math.max(PRICE_FACTOR_MIN, rawFactor));
  return Math.max(1, Math.round(basePrice * factor));
}
