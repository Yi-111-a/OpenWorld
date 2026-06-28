import { useTranslation } from "react-i18next";
import type { VendorGoodInfo } from "../../../types/api";
import { effectiveUnitPrice } from "../../shop/shop-selection-state";

// Selectable vendor goods list (Phase 5B). Selection drives the shared details
// panel; the buy action lives there. Each row shows the reputation-adjusted
// unit price + remaining stock from real data.
export interface GoodsListProps {
  goods: VendorGoodInfo[];
  selectedGoodId: string | null;
  onSelect: (goodId: string) => void;
  loading?: boolean;
  error?: boolean;
}

export function GoodsList({ goods, selectedGoodId, onSelect, loading, error }: GoodsListProps) {
  const { t } = useTranslation();
  return (
    <section className="wx-shop-col" aria-label={t("ui.shop.goods")}>
      <h3 className="wx-shop-col__title">{t("ui.shop.goods")}</h3>
      <div className="wx-shop-list" data-testid="shop-goods-list">
        {loading && <p className="wx-shop-state">{t("ui.shop.loading")}</p>}
        {error && <p className="wx-shop-state">{t("ui.shop.errors.vendorGone")}</p>}
        {!loading && !error && goods.length === 0 && (
          <p className="wx-shop-state">{t("ui.shop.noGoods")}</p>
        )}
        {goods.map((good) => {
          const selected = good.goodId === selectedGoodId;
          const soldOut = good.qty <= 0;
          return (
            <button
              type="button"
              key={good.goodId}
              className={`wx-shop-row wx-shop-row--btn${selected ? " is-selected" : ""}`}
              data-testid="shop-goods-row"
              data-selected={selected || undefined}
              aria-pressed={selected}
              disabled={soldOut}
              onClick={() => onSelect(good.goodId)}
            >
              <span className="wx-shop-row__main">
                <span className="wx-shop-row__name">{good.name}</span>
                <span className="wx-shop-row__meta">
                  🪙 {effectiveUnitPrice(good)} · {t("ui.shop.stock")} {good.qty}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
