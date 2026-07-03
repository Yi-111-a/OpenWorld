// server/src/api/routes/economy.ts
// 经济系统端点（Phase 3 / WX-ECON-REQ-004/005/008）。挂载于 /api（见 index.ts）。
//   GET  /api/vendor/:npcId?buyerId=     -> 该 NPC 的商铺（职业 + 货物 + 买家金币）
//   GET  /api/inventory/:characterId     -> 某角色的钱包 + 物品库
//   POST /api/buy  { buyerId, npcId, goodId, qty }      -> 被控买家向 NPC 购买（原子落库 + 事件 + NPC 记忆）
//   POST /api/sell { sellerId, npcId, itemName, itemKind, qty } -> 被控玩家把库内物品卖给在场 NPC
//
// 红线：仅被控角色可买/卖（玩家输入经命令+校验+落库，守 WX-SEC-REQ-001）；
//       买卖双方须同图同处；金额/库存非负整数；一笔交易在单事务内原子完成。

import { Router } from "express";
import type { Request, Response } from "express";
import { appContext } from "../../services/app-context.js";
import { getDb } from "../../store/db.js";
import {
  getControlledBy,
  getCharacterPosition,
} from "../../store/character-state-store.js";
import * as economyStore from "../../store/economy-store.js";
import { getReputation } from "../../store/reputation-store.js";
import { getRelationship } from "../../store/relationship-store.js";
import { priceModifier, type RelationshipLabel } from "../../core/relationship.js";
import { appendEvent } from "../../store/event-store.js";
import { applyReputationForEvent } from "../../services/reputation-service.js";
import { generateId } from "../../utils/id-generator.js";
import {
  resolveBuy,
  resolveSell,
  DEFAULT_INVENTORY_SLOTS,
  DEFAULT_INTERACT_RADIUS_PX,
  type PartyState,
} from "../../core/economy.js";
import { adjustUnitPrice, reputationTier, reputationLabel } from "../../core/reputation.js";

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

const router = Router();

/**
 * WX-REP-REQ-004/005/006 + WX-ECON-REQ-012：构造商铺响应（货物附实收价 + seller 对 buyer 的声望）。
 * effectiveUnitPrice 叠加关系物价修正（仇人 +30%），与 POST /api/buy 实际结算价保持一致
 * （否则商铺预览价会比实付价低，误导玩家）。relationshipPriceModifier 缺省/0 → 与现状相同。
 */
function buildVendorPayload(npcId: string, buyerId: string | null) {
  const score = buyerId ? getReputation(npcId, buyerId) : 0;
  const relMod = buyerId ? safeRelationshipPriceModifier(npcId, buyerId) : 0;
  const goods = economyStore.getVendorGoods(npcId).map((g) => {
    const reputationAdjusted = adjustUnitPrice(g.unitPrice, score);
    const effectiveUnitPrice =
      relMod === 0 ? reputationAdjusted : Math.max(1, Math.round(reputationAdjusted * (1 + relMod)));
    return { ...g, basePrice: g.unitPrice, effectiveUnitPrice };
  });
  const tier = reputationTier(score);
  return {
    npcId,
    occupation: economyStore.getVendorOccupation(npcId),
    goods,
    buyerGold: buyerId ? economyStore.getGold(buyerId) : null,
    reputation: buyerId ? { score, tier, label: reputationLabel(tier) } : null,
  };
}

const SELL_UNIT_PRICE = 3; // 简化买回价：NPC 按每件固定 3 金币收购玩家物品。

const HTTP_FOR_CODE: Record<string, number> = {
  bad_request: 400,
  not_found: 404,
  cross_map: 409,
  out_of_range: 409,
  insufficient_stock: 409,
  insufficient_gold: 409,
  inventory_full: 409,
  insufficient_items: 409,
};

function partyState(characterId: string): PartyState | null {
  try {
    const s = appContext.characterManager.getState(characterId);
    return {
      id: characterId,
      mapId: s.mapId ?? null,
      location: s.location,
      pos: getCharacterPosition(characterId),
    };
  } catch {
    return null;
  }
}

function characterExists(characterId: string): boolean {
  try {
    appContext.characterManager.getProfile(characterId);
    return true;
  } catch {
    return false;
  }
}

// GET /api/vendor/:npcId
router.get("/vendor/:npcId", (req: Request, res: Response) => {
  const npcId = String(req.params.npcId);
  if (!characterExists(npcId) || !economyStore.hasVendor(npcId)) {
    res.status(404).json({ error: `no vendor: ${npcId}` });
    return;
  }
  const buyerId = typeof req.query.buyerId === "string" ? req.query.buyerId : null;
  res.json(buildVendorPayload(npcId, buyerId));
});

// GET /api/inventory/:characterId
router.get("/inventory/:characterId", (req: Request, res: Response) => {
  const characterId = String(req.params.characterId);
  if (!characterExists(characterId)) {
    res.status(404).json({ error: "Character not found" });
    return;
  }
  res.json({
    characterId,
    gold: economyStore.getGold(characterId),
    slots: DEFAULT_INVENTORY_SLOTS,
    items: economyStore.getInventory(characterId),
  });
});

// POST /api/buy
router.post("/buy", (req: Request, res: Response) => {
  const { buyerId, npcId, goodId, qty } = req.body ?? {};
  if (typeof buyerId !== "string" || typeof npcId !== "string" || typeof goodId !== "string") {
    res.status(400).json({ error: "buyerId, npcId, goodId are required" });
    return;
  }
  const quantity = typeof qty === "number" ? qty : 1;

  if (!characterExists(buyerId) || !characterExists(npcId)) {
    res.status(404).json({ error: "Character not found" });
    return;
  }
  if (!getControlledBy(buyerId)) {
    res.status(409).json({ ok: false, code: "not_controlled", error: "只有被控角色可购买" });
    return;
  }
  const buyer = partyState(buyerId);
  const seller = partyState(npcId);
  if (!buyer || !seller) {
    res.status(404).json({ error: "Character state not found" });
    return;
  }

  const result = resolveBuy({
    buyer: {
      ...buyer,
      gold: economyStore.getGold(buyerId),
      slotCount: economyStore.getInventorySlotCount(buyerId),
      slots: DEFAULT_INVENTORY_SLOTS,
    },
    seller,
    goods: economyStore.getVendorGoods(npcId),
    goodId,
    qty: quantity,
    interactRadiusPx: DEFAULT_INTERACT_RADIUS_PX,
    // WX-REP-REQ-004：按 seller 对 buyer 的当前声望调价（购买前读取，购买后再 +3）。
    reputationScore: getReputation(npcId, buyerId),
    // WX-ECON-REQ-012：叠加买家对卖家的关系物价修正（仇人 +30%）。不受 WX_AGENT_BRAIN 门控——
    // 关系数值本身（spec/020）常驻，这里只是新增一个消费方，读取已存在的关系行不需要额外门控
    // （与 getReputation 读取声望定价同理）。
    relationshipPriceModifier: safeRelationshipPriceModifier(npcId, buyerId),
  });

  if (!result.ok) {
    res.status(HTTP_FOR_CODE[result.code] ?? 409).json({ ok: false, code: result.code, error: result.message });
    return;
  }

  const time = appContext.worldManager.getCurrentTime();
  const eventId = generateId();

  // 原子事务：扣买家金、加卖家金、减货存、加买家物品、记事件。
  const tx = getDb().transaction(() => {
    economyStore.setGold(buyerId, result.goldAfter);
    economyStore.setGold(npcId, economyStore.getGold(npcId) + result.sellerGoldDelta);
    economyStore.setVendorGoodQty(npcId, result.goodId, result.vendorQtyAfter);
    economyStore.addInventoryItem({
      id: generateId(),
      ownerId: buyerId,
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
      actorId: buyerId,
      targetId: npcId,
      location: seller.location,
      data: {
        goodId: result.goodId,
        name: result.name,
        kind: result.kind,
        qty: result.qty,
        unitPrice: result.unitPrice,
        totalPrice: result.totalPrice,
        goldBefore: result.goldBefore,
        goldAfter: result.goldAfter,
        vendorQtyAfter: result.vendorQtyAfter,
      },
      tags: ["economy", "trade"],
    });
    // Phase 8（WX-REP-REQ-003）：卖家对买家声望 +（npc_goods_sold）。同事务、确定性、不经 LLM。
    applyReputationForEvent({
      holderId: npcId,
      towardId: buyerId,
      eventType: "npc_goods_sold",
      gameTime: time,
      location: seller.location,
    });
  });
  tx();

  // NPC 把这笔买卖写入记忆（接入既有记忆系统 → 影响后续对话）。
  try {
    const buyerName = appContext.characterManager.getProfile(buyerId).name;
    appContext.characterManager.memoryManager.addMemory({
      characterId: npcId,
      type: "experience",
      content: `把${result.name}卖给了${buyerName}，得了${result.totalPrice}枚铜钱。`,
      gameTime: time,
      importance: 4,
      emotionalValence: 1,
      emotionalIntensity: 2,
      relatedCharacters: [buyerId],
      relatedLocation: seller.location,
      tags: ["trade"],
    });
  } catch {
    // 记忆写入失败不影响交易（交易已落库）。
  }

  res.json({
    ok: true,
    eventId,
    buyerId,
    npcId,
    goldAfter: result.goldAfter,
    vendor: buildVendorPayload(npcId, buyerId),
    inventory: economyStore.getInventory(buyerId),
  });
});

// POST /api/sell
router.post("/sell", (req: Request, res: Response) => {
  const { sellerId, npcId, itemName, itemKind, qty } = req.body ?? {};
  if (typeof sellerId !== "string" || typeof npcId !== "string" || typeof itemName !== "string" || typeof itemKind !== "string") {
    res.status(400).json({ error: "sellerId, npcId, itemName, itemKind are required" });
    return;
  }
  const quantity = typeof qty === "number" ? qty : 1;

  if (!characterExists(sellerId) || !characterExists(npcId)) {
    res.status(404).json({ error: "Character not found" });
    return;
  }
  if (!getControlledBy(sellerId)) {
    res.status(409).json({ ok: false, code: "not_controlled", error: "只有被控角色可出售" });
    return;
  }
  const seller = partyState(sellerId);
  const buyerNpc = partyState(npcId);
  if (!seller || !buyerNpc) {
    res.status(404).json({ error: "Character state not found" });
    return;
  }
  const owned = economyStore.getInventory(sellerId).find((i) => i.name === itemName && i.kind === itemKind);

  const result = resolveSell({
    seller: { ...seller, gold: economyStore.getGold(sellerId) },
    buyerNpc: { ...buyerNpc, gold: economyStore.getGold(npcId) },
    itemName,
    itemKind,
    ownedQty: owned?.qty ?? 0,
    qty: quantity,
    unitPrice: SELL_UNIT_PRICE,
    interactRadiusPx: DEFAULT_INTERACT_RADIUS_PX,
  });

  if (!result.ok) {
    res.status(HTTP_FOR_CODE[result.code] ?? 409).json({ ok: false, code: result.code, error: result.message });
    return;
  }

  const time = appContext.worldManager.getCurrentTime();
  const eventId = generateId();
  const tx = getDb().transaction(() => {
    economyStore.removeInventoryItem(sellerId, itemName, itemKind, result.qty);
    economyStore.setGold(sellerId, result.sellerGoldAfter);
    economyStore.setGold(npcId, result.npcGoldAfter);
    appendEvent({
      id: eventId,
      gameDay: time.day,
      gameTick: time.tick,
      type: "npc_goods_bought",
      actorId: sellerId,
      targetId: npcId,
      location: seller.location,
      data: { itemName, itemKind, qty: result.qty, unitPrice: result.unitPrice, totalPrice: result.totalPrice },
      tags: ["economy", "trade"],
    });
    // Phase 8（WX-REP-REQ-003）：NPC 对卖家声望 +（npc_goods_bought）。同事务、确定性、不经 LLM。
    applyReputationForEvent({
      holderId: npcId,
      towardId: sellerId,
      eventType: "npc_goods_bought",
      gameTime: time,
      location: seller.location,
    });
  });
  tx();

  res.json({
    ok: true,
    eventId,
    goldAfter: result.sellerGoldAfter,
    inventory: economyStore.getInventory(sellerId),
  });
});

export default router;
