// Map the real server gameplay error `code` strings (economy.ts / needs.ts) to
// shop i18n keys (Phase 5). The spec uses some aliased names (too_far,
// different_map); the AUTHORITATIVE codes are out_of_range / cross_map, so the
// alias lives only here, in the presentation layer.

export function shopErrorI18nKey(code?: string): string {
  switch (code) {
    case "insufficient_gold":
      return "ui.shop.errors.insufficient_gold";
    case "insufficient_stock":
      return "ui.shop.errors.insufficient_stock";
    case "insufficient_items":
      return "ui.shop.errors.insufficient_items";
    case "inventory_full":
      return "ui.shop.errors.inventory_full";
    case "bad_request":
      return "ui.shop.errors.invalid_quantity";
    case "not_found":
      return "ui.shop.errors.item_not_found";
    case "not_owned":
      return "ui.shop.errors.not_owned";
    case "not_usable":
      return "ui.shop.errors.not_usable";
    case "out_of_range": // spec alias: too_far
      return "ui.shop.errors.too_far";
    case "cross_map": // spec alias: different_map
      return "ui.shop.errors.different_map";
    case "not_controlled":
      return "ui.shop.errors.not_controlled";
    case "low_reputation":
      return "ui.shop.errors.low_reputation";
    case "network_error":
      return "ui.shop.errors.network";
    default:
      return "ui.shop.errors.generic";
  }
}

/** Errors that mean the trade partners are no longer co-located → close the
 * shop and resume the world (§13). */
export function shopErrorClosesWindow(code?: string): boolean {
  return code === "out_of_range" || code === "cross_map";
}
