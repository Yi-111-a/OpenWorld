import { describe, it, expect } from "vitest";
import { shopErrorI18nKey, shopErrorClosesWindow } from "../shop-errors";

describe("shopErrorI18nKey", () => {
  it("maps the real server codes to shop i18n keys", () => {
    expect(shopErrorI18nKey("insufficient_gold")).toBe("ui.shop.errors.insufficient_gold");
    expect(shopErrorI18nKey("insufficient_stock")).toBe("ui.shop.errors.insufficient_stock");
    expect(shopErrorI18nKey("insufficient_items")).toBe("ui.shop.errors.insufficient_items");
    expect(shopErrorI18nKey("inventory_full")).toBe("ui.shop.errors.inventory_full");
    expect(shopErrorI18nKey("not_usable")).toBe("ui.shop.errors.not_usable");
  });

  it("aliases the spec names to the authoritative codes (out_of_range / cross_map)", () => {
    expect(shopErrorI18nKey("out_of_range")).toBe("ui.shop.errors.too_far");
    expect(shopErrorI18nKey("cross_map")).toBe("ui.shop.errors.different_map");
  });

  it("falls back to a generic message for unknown codes", () => {
    expect(shopErrorI18nKey(undefined)).toBe("ui.shop.errors.generic");
    expect(shopErrorI18nKey("totally_new_code")).toBe("ui.shop.errors.generic");
  });
});

describe("shopErrorClosesWindow", () => {
  it("closes only when the trade partners are no longer co-located", () => {
    expect(shopErrorClosesWindow("out_of_range")).toBe(true);
    expect(shopErrorClosesWindow("cross_map")).toBe(true);
    expect(shopErrorClosesWindow("insufficient_gold")).toBe(false);
    expect(shopErrorClosesWindow(undefined)).toBe(false);
  });
});
