import { useTranslation } from "react-i18next";
import type { InventoryItemInfo } from "../../../types/api";
import { inventoryItemKey } from "../../shop/shop-types";

// Selectable buyer inventory list (Phase 5B). Selection drives the shared
// details panel; sell/use actions live there. Shows held quantity from real
// inventory data — never a fabricated count.
export interface InventoryGridProps {
  items: InventoryItemInfo[];
  selectedItemKey: string | null;
  onSelect: (itemKey: string) => void;
  loading?: boolean;
}

export function InventoryGrid({ items, selectedItemKey, onSelect, loading }: InventoryGridProps) {
  const { t } = useTranslation();
  return (
    <section className="wx-shop-col" aria-label={t("ui.shop.inventory")}>
      <h3 className="wx-shop-col__title">{t("ui.shop.inventory")}</h3>
      <div className="wx-shop-list" data-testid="shop-inventory-list">
        {loading && <p className="wx-shop-state">{t("ui.shop.loading")}</p>}
        {!loading && items.length === 0 && (
          <p className="wx-shop-state">{t("ui.shop.emptyBag")}</p>
        )}
        {items.map((item) => {
          const key = inventoryItemKey(item);
          const selected = key === selectedItemKey;
          return (
            <button
              type="button"
              key={item.id}
              className={`wx-shop-row wx-shop-row--btn${selected ? " is-selected" : ""}`}
              data-testid="shop-inventory-row"
              data-selected={selected || undefined}
              aria-pressed={selected}
              onClick={() => onSelect(key)}
            >
              <span className="wx-shop-row__main">
                <span className="wx-shop-row__name">{item.name}</span>
                <span className="wx-shop-row__meta">×{item.qty}</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
