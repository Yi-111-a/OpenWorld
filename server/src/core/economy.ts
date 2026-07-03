// server/src/core/economy.ts
// 经济系统纯领域规则（Phase 3 / WX-ECON-REQ-005/008）。零 IO、可单测。
// LLM 永不直接改钱包/库存：所有变化必须经此校验 + 路由层落库 + 事件（守 WX-SEC-REQ-001）。
// Phase 8（WX-REP-REQ-004）：resolveBuy 增可选 reputationScore（seller 对 buyer），用纯函数
// adjustUnitPrice 调价；reputationScore 缺省/0 时单价恒等于基准价 → Phase 3 行为逐字不变。

import { adjustUnitPrice } from "./reputation.js";

export const DEFAULT_INVENTORY_SLOTS = 12;
export const DEFAULT_INTERACT_RADIUS_PX = 96;

/**
 * WX-ECON-REQ-009 — 商贩按游戏日回补已售存量的**纯规则**（零 IO、零随机、可单测）。
 * 每跨一个游戏日边界，若当前存量低于初始存量则回补 1（钳制 ≤ seedQty）；
 * 已达/超过初始存量（未售出）→ 返回 currentQty（无动作 → 零事件零变化）。
 * seedQty 为 null/负（旧库未回填或异常）→ 视为不补货，返回 currentQty。
 */
export function resolveRestock(currentQty: number, seedQty: number | null | undefined): number {
  const cur = Math.max(0, Math.trunc(currentQty));
  if (seedQty === null || seedQty === undefined) return cur;
  const seed = Math.trunc(seedQty);
  if (seed < 0) return cur;
  if (cur < seed) return cur + 1;
  return cur;
}

export type BuyError =
  | "bad_request"
  | "cross_map"
  | "out_of_range"
  | "not_found"
  | "insufficient_stock"
  | "insufficient_gold"
  | "inventory_full";

export type SellError = "bad_request" | "cross_map" | "out_of_range" | "not_found" | "insufficient_items";

export interface PartyState {
  id: string;
  mapId: string | null;
  location: string;
  pos?: { x: number; y: number } | null;
}

export interface VendorGood {
  goodId: string;
  name: string;
  kind: string;
  unitPrice: number;
  qty: number;
}

export interface ResolveBuyParams {
  buyer: PartyState & { gold: number; slotCount: number; slots: number };
  seller: PartyState;
  goods: VendorGood[];
  goodId: string;
  qty: number;
  interactRadiusPx?: number;
  /** seller 对 buyer 的声望（WX-REP-REQ-004）；缺省 0 → 单价 == 基准价（Phase 3 不变）。 */
  reputationScore?: number;
  /**
   * WX-ECON-REQ-012（spec/023 §3）：买家对卖家关系标签的物价修正（如"仇人"+0.3）；缺省/0 →
   * 单价不变（现状回归）。由调用方读取 relationship-store 传入 —— 本模块零 IO，不直接查库/
   * 查关系。叠加在声望调价 factor 之上：effective = round(声望调价单价 * (1 + relMod))。
   */
  relationshipPriceModifier?: number;
}

export type ResolveBuyResult =
  | { ok: false; code: BuyError; message: string }
  | {
      ok: true;
      goodId: string;
      name: string;
      kind: string;
      qty: number;
      /** 实收单价（声望调价后；reputationScore=0 时等于 basePrice）。 */
      unitPrice: number;
      /** 货架基准单价（未调价）。 */
      basePrice: number;
      totalPrice: number;
      goldBefore: number;
      goldAfter: number;
      sellerGoldDelta: number;
      vendorQtyAfter: number;
    };

/**
 * 近邻判定（服务端权威）：必须**同一张图**；当买卖双方都有像素坐标时再叠加半径校验
 * （"走到摊前"的手感）。AI NPC 多无服务端权威坐标 → 退化为"同图即可"，由客户端把玩家走到
 * 摊主附近来体现近邻；坐标存在时则严格按距离。location 不作硬约束（同城不同区仍可交易）。
 */
function proximityError(
  buyer: PartyState,
  seller: PartyState,
  radiusPx: number,
): "cross_map" | "out_of_range" | null {
  if ((buyer.mapId ?? null) !== (seller.mapId ?? null)) return "cross_map";
  if (buyer.pos && seller.pos) {
    const d = Math.hypot(buyer.pos.x - seller.pos.x, buyer.pos.y - seller.pos.y);
    if (d > radiusPx) return "out_of_range";
  }
  return null;
}

export function resolveBuy(params: ResolveBuyParams): ResolveBuyResult {
  const { buyer, seller, goods, goodId } = params;
  const qty = params.qty;
  const radius = params.interactRadiusPx ?? DEFAULT_INTERACT_RADIUS_PX;

  if (!Number.isInteger(qty) || qty < 1) {
    return { ok: false, code: "bad_request", message: "购买数量必须是正整数" };
  }

  const prox = proximityError(buyer, seller, radius);
  if (prox === "cross_map") {
    return { ok: false, code: "cross_map", message: "买卖双方不在同一张地图，无法交易" };
  }
  if (prox === "out_of_range") {
    return { ok: false, code: "out_of_range", message: "离摊主太远，先走近些再交易" };
  }

  const good = goods.find((g) => g.goodId === goodId);
  if (!good) {
    return { ok: false, code: "not_found", message: "摊主没有这件货" };
  }
  if (good.qty < qty) {
    return { ok: false, code: "insufficient_stock", message: "存货不足" };
  }

  // WX-REP-REQ-004：按 seller 对 buyer 的声望调价（缺省 0 → 等于基准价）。
  const reputationAdjusted = adjustUnitPrice(good.unitPrice, params.reputationScore ?? 0);
  // WX-ECON-REQ-012：叠加买家对卖家的关系物价修正（仇人 +30% 等；缺省/0 → 不变，逐字节回归现状）。
  const relMod = params.relationshipPriceModifier ?? 0;
  const effectiveUnitPrice = relMod === 0 ? reputationAdjusted : Math.max(1, Math.round(reputationAdjusted * (1 + relMod)));
  const totalPrice = effectiveUnitPrice * qty;
  if (buyer.gold < totalPrice) {
    return { ok: false, code: "insufficient_gold", message: "金币不够" };
  }
  // 同名物品在库内合并占一槽：库里已有则不增槽，否则需有空槽。
  // 这里不知库内是否已有同名货 → 路由层在事务里加货前不再判满；保守起见：库满且为新物则拒。
  if (buyer.slotCount >= buyer.slots) {
    // 仅当确实需要新槽时才满——路由层传入"加这件货是否需要新槽"已折算进 slotCount/slots 语义：
    // 约定 slotCount 为"加该货后仍需占用的槽位数下界"。简化为：库满即拒新购。
    return { ok: false, code: "inventory_full", message: "背包已满" };
  }

  return {
    ok: true,
    goodId: good.goodId,
    name: good.name,
    kind: good.kind,
    qty,
    unitPrice: effectiveUnitPrice,
    basePrice: good.unitPrice,
    totalPrice,
    goldBefore: buyer.gold,
    goldAfter: buyer.gold - totalPrice,
    sellerGoldDelta: totalPrice,
    vendorQtyAfter: good.qty - qty,
  };
}

export interface ResolveSellParams {
  seller: PartyState & { gold: number };
  buyerNpc: PartyState & { gold: number };
  itemName: string;
  itemKind: string;
  ownedQty: number;
  qty: number;
  unitPrice: number;
  interactRadiusPx?: number;
}

export type ResolveSellResult =
  | { ok: false; code: SellError; message: string }
  | {
      ok: true;
      qty: number;
      unitPrice: number;
      totalPrice: number;
      sellerGoldAfter: number;
      npcGoldAfter: number;
    };

/** 出售镜像购买：玩家把库内物品卖给在场 NPC，换取金币（NPC 付钱、收物）。 */
export function resolveSell(params: ResolveSellParams): ResolveSellResult {
  const { seller, buyerNpc, qty, unitPrice } = params;
  const radius = params.interactRadiusPx ?? DEFAULT_INTERACT_RADIUS_PX;

  if (!Number.isInteger(qty) || qty < 1 || !Number.isInteger(unitPrice) || unitPrice < 1) {
    return { ok: false, code: "bad_request", message: "数量与单价必须是正整数" };
  }
  const prox = proximityError(seller, buyerNpc, radius);
  if (prox === "cross_map") {
    return { ok: false, code: "cross_map", message: "不在同一张地图" };
  }
  if (prox === "out_of_range") {
    return { ok: false, code: "out_of_range", message: "离对方太远" };
  }
  if (params.ownedQty < qty) {
    return { ok: false, code: "insufficient_items", message: "你没有这么多这件物品" };
  }
  const totalPrice = unitPrice * qty;
  return {
    ok: true,
    qty,
    unitPrice,
    totalPrice,
    sellerGoldAfter: seller.gold + totalPrice,
    npcGoldAfter: Math.max(0, buyerNpc.gold - totalPrice),
  };
}
