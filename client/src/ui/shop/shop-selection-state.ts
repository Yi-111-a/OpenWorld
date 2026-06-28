// Pure shop selection / pricing helpers (Phase 5). No React, no network — these
// derive PREVIEW values only. The server response is always the final authority
// on gold, stock and totals; nothing here re-implements server pricing.

import type { VendorGoodInfo, InventoryItemInfo } from "../../types/api";

/** Reputation-adjusted unit price when present, else the base unit price. */
export function effectiveUnitPrice(good: Pick<VendorGoodInfo, "unitPrice" | "effectiveUnitPrice">): number {
  return typeof good.effectiveUnitPrice === "number" ? good.effectiveUnitPrice : good.unitPrice;
}

/** Base (pre-reputation) unit price when present, else the unit price. */
export function baseUnitPrice(good: Pick<VendorGoodInfo, "unitPrice" | "basePrice">): number {
  return typeof good.basePrice === "number" ? good.basePrice : good.unitPrice;
}

/** Signed reputation adjustment (effective − base) for display only. */
export function reputationPriceDelta(good: VendorGoodInfo): number {
  return effectiveUnitPrice(good) - baseUnitPrice(good);
}

export function clamp(n: number, min: number, max: number): number {
  if (Number.isNaN(n)) return min;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

/** Most units of `good` a buyer with `gold` could afford AND the vendor stocks.
 * `gold == null` (unknown buyer) → limited only by stock. Always ≥ 0. */
export function maxBuyQuantity(good: Pick<VendorGoodInfo, "qty" | "unitPrice" | "effectiveUnitPrice">, gold: number | null): number {
  const stock = Math.max(0, Math.floor(good.qty));
  if (gold == null) return stock;
  const price = effectiveUnitPrice(good);
  if (price <= 0) return stock;
  return Math.max(0, Math.min(stock, Math.floor(gold / price)));
}

export function maxSellQuantity(item: Pick<InventoryItemInfo, "qty">): number {
  return Math.max(0, Math.floor(item.qty));
}

/** Clamp a requested quantity into the valid [1, max] range (0 when max is 0). */
export function clampTradeQuantity(requested: number, max: number): number {
  if (max <= 0) return 0;
  return clamp(requested, 1, max);
}

export function previewTotal(unitPrice: number, qty: number): number {
  return Math.max(0, Math.floor(unitPrice) * Math.max(0, Math.floor(qty)));
}
