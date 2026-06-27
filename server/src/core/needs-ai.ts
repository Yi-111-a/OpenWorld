// server/src/core/needs-ai.ts
// 需求驱动自主的**确定性纯规则**（Phase 9 / WX-AUTO-REQ-001）。零 IO、零 LLM、无挂钟/随机。
// 把"体力/生命跌破阈值"映射为"用背包食物 / 向同图摊主买食物 / 不动作"。
// 复用 core/needs.ts 的 resolveItemEffect 保证"什么能恢复什么 stat"与 Phase 4 用物规则一致。

import { resolveItemEffect, type NeedStat } from "./needs.js";

/** 体力 < 此值 → 饿/累（最常触发，体力自然衰减）。 */
export const STAMINA_HUNGRY_AT = 40;
/** 生命 < 此值 → 伤（需药）。 */
export const HP_HURT_AT = 50;

export interface InventoryLite {
  name: string;
  kind: string;
}

export interface VendorGoodLite {
  npcId: string;
  goodId: string;
  name: string;
  kind: string;
  unitPrice: number;
  qty: number;
}

export interface NeedsAiInput {
  stamina: number;
  hp: number;
  inventory: InventoryLite[];
  /** 同图摊主可购买的货（调用方已按"同图"过滤）。 */
  vendorGoods: VendorGoodLite[];
  gold: number;
}

export type NeedsAction =
  | { type: "none" }
  | { type: "use"; itemName: string; itemKind: string; stat: NeedStat }
  | { type: "buy"; npcId: string; goodId: string; stat: NeedStat };

/** 最紧迫需求：体力优先于生命（体力自然衰减、最常触发）。都不缺 → null。 */
function urgentStat(stamina: number, hp: number): NeedStat | null {
  if (stamina < STAMINA_HUNGRY_AT) return "stamina";
  if (hp < HP_HURT_AT) return "hp";
  return null;
}

function restoresStat(name: string, kind: string, stat: NeedStat): boolean {
  return resolveItemEffect(name, kind)?.stat === stat;
}

/**
 * WX-AUTO-REQ-001 — 由当前需求 + 背包 + 同图摊位确定性决定一个自主动作。
 * 优先用背包里能恢复目标 stat 的物品；否则买同图摊主**买得起**且能恢复目标 stat 的货（最便宜优先）。
 * 满值或无可行项 → { type: "none" }。
 */
export function decideNeedsAction(input: NeedsAiInput): NeedsAction {
  const stat = urgentStat(input.stamina, input.hp);
  if (!stat) return { type: "none" };

  // 1) 背包里能恢复目标 stat 的物品（按 name 升序，确定性）。
  const usable = input.inventory
    .filter((it) => restoresStat(it.name, it.kind, stat))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (usable[0]) {
    return { type: "use", itemName: usable[0].name, itemKind: usable[0].kind, stat };
  }

  // 2) 同图摊主买得起、有货、能恢复目标 stat 的货（按 unitPrice 升序、并列按 goodId 升序）。
  const buyable = input.vendorGoods
    .filter((g) => g.qty >= 1 && g.unitPrice <= input.gold && restoresStat(g.name, g.kind, stat))
    .sort((a, b) => (a.unitPrice - b.unitPrice) || a.goodId.localeCompare(b.goodId));
  if (buyable[0]) {
    return { type: "buy", npcId: buyable[0].npcId, goodId: buyable[0].goodId, stat };
  }

  return { type: "none" };
}
