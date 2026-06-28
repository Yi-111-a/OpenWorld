import { describe, it, expect } from "vitest";
import {
  effectiveUnitPrice,
  baseUnitPrice,
  reputationPriceDelta,
  maxBuyQuantity,
  maxSellQuantity,
  clampTradeQuantity,
  previewTotal,
} from "../shop-selection-state";

const good = (over: Partial<{ unitPrice: number; effectiveUnitPrice: number; basePrice: number; qty: number }> = {}) => ({
  goodId: "g",
  name: "tea",
  kind: "consumable",
  unitPrice: 10,
  qty: 5,
  ...over,
});

describe("shop pricing helpers", () => {
  it("uses effective price when present, else unit price", () => {
    expect(effectiveUnitPrice(good({ effectiveUnitPrice: 8 }))).toBe(8);
    expect(effectiveUnitPrice(good())).toBe(10);
  });

  it("uses base price when present, else unit price", () => {
    expect(baseUnitPrice(good({ basePrice: 12 }))).toBe(12);
    expect(baseUnitPrice(good())).toBe(10);
  });

  it("reputation delta is effective − base (negative = discount)", () => {
    expect(reputationPriceDelta(good({ basePrice: 10, effectiveUnitPrice: 8 }))).toBe(-2);
    expect(reputationPriceDelta(good({ basePrice: 10, effectiveUnitPrice: 13 }))).toBe(3);
  });
});

describe("maxBuyQuantity", () => {
  it("is limited by stock when gold is unknown", () => {
    expect(maxBuyQuantity(good({ qty: 4 }), null)).toBe(4);
  });
  it("is limited by affordability with the effective price", () => {
    expect(maxBuyQuantity(good({ qty: 10, effectiveUnitPrice: 8 }), 20)).toBe(2);
  });
  it("is the lesser of stock and affordability", () => {
    expect(maxBuyQuantity(good({ qty: 3, effectiveUnitPrice: 5 }), 100)).toBe(3);
  });
  it("is zero when the buyer cannot afford one", () => {
    expect(maxBuyQuantity(good({ qty: 5, effectiveUnitPrice: 10 }), 3)).toBe(0);
  });
});

describe("quantity clamping", () => {
  it("maxSellQuantity follows held qty", () => {
    expect(maxSellQuantity({ qty: 7 })).toBe(7);
  });
  it("clampTradeQuantity keeps requests in [1, max]", () => {
    expect(clampTradeQuantity(0, 5)).toBe(1);
    expect(clampTradeQuantity(9, 5)).toBe(5);
    expect(clampTradeQuantity(3, 5)).toBe(3);
  });
  it("clampTradeQuantity is 0 when nothing is available", () => {
    expect(clampTradeQuantity(1, 0)).toBe(0);
  });
  it("previewTotal multiplies unit by qty (never negative)", () => {
    expect(previewTotal(8, 3)).toBe(24);
    expect(previewTotal(8, 0)).toBe(0);
  });
});
