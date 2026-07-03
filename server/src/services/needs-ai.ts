// server/src/services/needs-ai.ts — Phase 9 需求驱动自主（WX-AUTO-REQ-002）。
// 模拟层（服务端内部可信）：非被控 AI 经**纯规则** decideNeedsAction + **既有命令/规则**
// （resolveBuy + Phase 4 用物规则）在**单事务**内自主"用食物/买食物→恢复"，追加带 autonomy 标签的
// 既有事件（npc_goods_sold / item_used）。确定性、有界：每 AI 每 tick ≤1 动作、全局 ≤ maxActionsPerTick。
// 守 WX-SEC-REQ-001：LLM 不参与；被控角色一律排除。

import { appContext } from "./app-context.js";
import { getDb } from "../store/db.js";
import * as economyStore from "../store/economy-store.js";
import * as needsStore from "../store/needs-store.js";
import {
  getCharacterPosition,
  listControlledCharacterIds,
} from "../store/character-state-store.js";
import { getReputation } from "../store/reputation-store.js";
import { getRelationship } from "../store/relationship-store.js";
import { priceModifier, type RelationshipLabel } from "../core/relationship.js";
import { appendEvent } from "../store/event-store.js";
import { applyReputationForEvent } from "./reputation-service.js";
import { generateId } from "../utils/id-generator.js";
import { absoluteTick, getTicksPerScene } from "../utils/time-helpers.js";
import {
  settleNeeds,
  resolveItemEffect,
  applyEffect,
  staminaDecayPerTick,
  NEEDS_MAX,
  type NeedsRow,
} from "../core/needs.js";
import {
  resolveBuy,
  DEFAULT_INVENTORY_SLOTS,
  DEFAULT_INTERACT_RADIUS_PX,
  type PartyState,
} from "../core/economy.js";
import { decideNeedsAction, type VendorGoodLite } from "../core/needs-ai.js";

export interface StepAiNeedsResult {
  used: string[];
  bought: string[];
}

/**
 * WX-ECON-REQ-012（spec/023 §3）— (seller 对 buyer) 关系标签 → 物价修正。Read-only lookup;
 * never throws (a store/lookup failure degrades to 0, i.e. no price change).
 */
function safeRelationshipPriceModifier(sellerId: string, buyerId: string): number {
  try {
    return priceModifier(getRelationship(sellerId, buyerId).label as RelationshipLabel);
  } catch {
    return 0;
  }
}

/** 最小角色/世界依赖接口（默认取全局 appContext；模拟引擎可注入自己的实例，离线引导器亦然）。 */
interface CharManagerLike {
  getState(id: string): { mapId?: string | null; location: string };
  getAllProfiles(): { id: string }[];
}
interface WorldManagerLike {
  getCurrentTime(): { day: number; tick: number };
}

export interface StepAiNeedsOpts {
  maxActionsPerTick?: number;
  characterManager?: CharManagerLike;
  worldManager?: WorldManagerLike;
}

function rowOrFull(id: string, tick: number): NeedsRow {
  return needsStore.getNeedsRow(id) ?? { hp: NEEDS_MAX, stamina: NEEDS_MAX, updatedTick: tick };
}

/**
 * WX-AUTO-REQ-002 — 让非被控 AI 自主满足需求。每个 AI 每 tick 至多一动作、全局 ≤ maxActionsPerTick。
 * @param aiIds 候选角色 id（调用方传入；本函数内部再排除被控者、并按 id 升序保证确定性）
 */
export function stepAiNeeds(aiIds: string[], opts: StepAiNeedsOpts = {}): StepAiNeedsResult {
  const used: string[] = [];
  const bought: string[] = [];
  let budget = Math.max(0, Math.floor(opts.maxActionsPerTick ?? 8));

  const cm: CharManagerLike = opts.characterManager ?? appContext.characterManager;
  const wm: WorldManagerLike = opts.worldManager ?? appContext.worldManager;

  const stateOf = (id: string): { mapId: string | null; location: string } | null => {
    try {
      const s = cm.getState(id);
      return { mapId: s.mapId ?? null, location: s.location };
    } catch {
      return null;
    }
  };
  const partyState = (id: string): PartyState | null => {
    const s = stateOf(id);
    if (!s) return null;
    return { id, mapId: s.mapId, location: s.location, pos: getCharacterPosition(id) };
  };
  // 同图判定与经济近邻一致：单图世界（双方 mapId 皆 null）视为同图；多图则需同一真实 mapId。
  const sameMap = (aMap: string | null, bMap: string | null) => (aMap ?? null) === (bMap ?? null);
  const sameMapVendorGoods = (aiId: string, aiMap: string | null): VendorGoodLite[] => {
    const out: VendorGoodLite[] = [];
    for (const p of cm.getAllProfiles()) {
      if (p.id === aiId) continue;
      if (!economyStore.hasVendor(p.id)) continue;
      if (!sameMap(aiMap, stateOf(p.id)?.mapId ?? null)) continue;
      for (const g of economyStore.getVendorGoods(p.id)) {
        out.push({ npcId: p.id, goodId: g.goodId, name: g.name, kind: g.kind, unitPrice: g.unitPrice, qty: g.qty });
      }
    }
    return out;
  };

  const controlled = new Set(listControlledCharacterIds());
  const time = wm.getCurrentTime();
  const absTick = absoluteTick(time);
  const decay = staminaDecayPerTick(getTicksPerScene());

  for (const ai of [...aiIds].sort((a, b) => a.localeCompare(b))) {
    if (budget <= 0) break;
    if (controlled.has(ai)) continue;

    const st = stateOf(ai);
    if (!st) continue;

    const needs = settleNeeds(rowOrFull(ai, absTick), absTick, decay);
    const inventory = economyStore.getInventory(ai).map((i) => ({ name: i.name, kind: i.kind }));
    const vendorGoods = sameMapVendorGoods(ai, st.mapId);
    const gold = economyStore.getGold(ai);

    const action = decideNeedsAction({ stamina: needs.stamina, hp: needs.hp, inventory, vendorGoods, gold });

    if (action.type === "use") {
      const effect = resolveItemEffect(action.itemName, action.itemKind);
      const owned = economyStore.getInventory(ai).find((i) => i.name === action.itemName && i.kind === action.itemKind);
      if (!effect || !owned || owned.qty < 1) continue;
      const after = applyEffect(needs, effect);
      const eventId = generateId();
      const tx = getDb().transaction(() => {
        economyStore.removeInventoryItem(ai, action.itemName, action.itemKind, 1);
        needsStore.setNeeds(ai, after.hp, after.stamina, absTick);
        appendEvent({
          id: eventId,
          gameDay: time.day,
          gameTick: time.tick,
          type: "item_used",
          actorId: ai,
          location: st.location,
          data: { itemName: action.itemName, itemKind: action.itemKind, stat: effect.stat, amount: effect.amount, hpAfter: after.hp, staminaAfter: after.stamina, autonomy: true },
          tags: ["needs", "autonomy"],
        });
      });
      tx();
      used.push(ai);
      budget--;
      continue;
    }

    if (action.type === "buy") {
      const seller = partyState(action.npcId);
      const buyer = partyState(ai);
      if (!seller || !buyer) continue;
      const result = resolveBuy({
        buyer: {
          ...buyer,
          gold,
          slotCount: economyStore.getInventorySlotCount(ai),
          slots: DEFAULT_INVENTORY_SLOTS,
        },
        seller,
        goods: economyStore.getVendorGoods(action.npcId),
        goodId: action.goodId,
        qty: 1,
        interactRadiusPx: DEFAULT_INTERACT_RADIUS_PX,
        reputationScore: getReputation(action.npcId, ai),
        // WX-ECON-REQ-012（spec/023 §3）：NPC 自主购买同样叠加关系物价修正，与玩家/brain 购买
        // 路径保持一致（不出现"AI 内部购买不涨价、玩家购买才涨价"的不一致）。
        relationshipPriceModifier: safeRelationshipPriceModifier(action.npcId, ai),
      });
      if (!result.ok) continue;

      const eventId = generateId();
      const tx = getDb().transaction(() => {
        economyStore.setGold(ai, result.goldAfter);
        economyStore.setGold(action.npcId, economyStore.getGold(action.npcId) + result.sellerGoldDelta);
        economyStore.setVendorGoodQty(action.npcId, result.goodId, result.vendorQtyAfter);
        economyStore.addInventoryItem({
          id: generateId(),
          ownerId: ai,
          kind: result.kind,
          name: result.name,
          qty: result.qty,
          day: time.day,
          tick: time.tick,
        });
        appendEvent({
          id: eventId,
          gameDay: time.day,
          gameTick: time.tick,
          type: "npc_goods_sold",
          actorId: ai,
          targetId: action.npcId,
          location: seller.location,
          data: {
            goodId: result.goodId,
            name: result.name,
            kind: result.kind,
            qty: result.qty,
            unitPrice: result.unitPrice,
            totalPrice: result.totalPrice,
            goldAfter: result.goldAfter,
            vendorQtyAfter: result.vendorQtyAfter,
            autonomy: true,
          },
          tags: ["economy", "trade", "autonomy"],
        });
        // Phase 8：卖家对买家声望 +（与玩家购买同规则）。
        applyReputationForEvent({
          holderId: action.npcId,
          towardId: ai,
          eventType: "npc_goods_sold",
          gameTime: time,
          location: seller.location,
        });
      });
      tx();
      bought.push(ai);
      budget--;
      continue;
    }
  }

  return { used, bought };
}
