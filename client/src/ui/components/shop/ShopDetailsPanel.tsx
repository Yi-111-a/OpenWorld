import { useTranslation } from "react-i18next";
import { PixelButton } from "../primitives/PixelButton";
import { QuantityStepper } from "../primitives/QuantityStepper";
import type { VendorGoodInfo, InventoryItemInfo } from "../../../types/api";
import {
  effectiveUnitPrice,
  baseUnitPrice,
  reputationPriceDelta,
  maxBuyQuantity,
  maxSellQuantity,
  clampTradeQuantity,
  previewTotal,
} from "../../shop/shop-selection-state";

// Details + reputation pricing + quantity + summary + actions (Phase 5B). The
// total is a PREVIEW only (effective unit × qty); the server response is final.
// No sell quote exists in the API, so the sell side shows holdings only and
// never invents a price.
export interface ShopDetailsPanelProps {
  good: VendorGoodInfo | null;
  item: InventoryItemInfo | null;
  gold: number;
  quantity: number;
  onQuantity: (n: number) => void;
  pending: boolean;
  onBuy: (good: VendorGoodInfo, qty: number) => void;
  onSell: (item: InventoryItemInfo, qty: number) => void;
  onUse: (item: InventoryItemInfo) => void;
}

export function ShopDetailsPanel(props: ShopDetailsPanelProps) {
  const { t } = useTranslation();
  const { good, item, gold, quantity, onQuantity, pending } = props;

  if (!good && !item) {
    return (
      <div className="wx-shop-details" data-testid="shop-details">
        <p className="wx-shop-state">{t("ui.shop.selectHint")}</p>
      </div>
    );
  }

  if (good) {
    const unit = effectiveUnitPrice(good);
    const base = baseUnitPrice(good);
    const delta = reputationPriceDelta(good);
    const max = maxBuyQuantity(good, gold);
    const qty = clampTradeQuantity(quantity, max);
    const total = previewTotal(unit, qty);
    return (
      <div className="wx-shop-details" data-testid="shop-details">
        <div className="wx-shop-details__name">{good.name}</div>
        <dl className="wx-shop-prices">
          {delta !== 0 && (
            <div className="wx-shop-prices__row">
              <dt>{t("ui.shop.basePrice")}</dt>
              <dd data-testid="shop-base-price">🪙 {base}</dd>
            </div>
          )}
          {delta !== 0 && (
            <div className="wx-shop-prices__row">
              <dt>{t("ui.shop.reputation")}</dt>
              <dd data-testid="shop-rep-delta">{delta > 0 ? `+${delta}` : delta}</dd>
            </div>
          )}
          <div className="wx-shop-prices__row wx-shop-prices__row--strong">
            <dt>{t("ui.shop.price")}</dt>
            <dd data-testid="shop-unit-price">🪙 {unit}</dd>
          </div>
        </dl>
        <div className="wx-shop-trade">
          <QuantityStepper
            value={qty}
            min={max > 0 ? 1 : 0}
            max={Math.max(0, max)}
            disabled={pending || max <= 0}
            onChange={onQuantity}
            decreaseLabel={t("ui.shop.decrease")}
            increaseLabel={t("ui.shop.increase")}
            valueLabel={t("ui.shop.quantity")}
          />
          <div className="wx-shop-total" data-testid="shop-total">
            {t("ui.shop.total")} 🪙 {total}
          </div>
        </div>
        <div className="wx-shop-actions">
          <PixelButton
            size="md"
            variant="primary"
            loading={pending}
            disabled={pending || max <= 0}
            onClick={() => props.onBuy(good, qty)}
            data-testid="shop-buy"
          >
            {t("ui.shop.buy")}
          </PixelButton>
        </div>
      </div>
    );
  }

  // Inventory item (sell / use).
  const held = maxSellQuantity(item!);
  const qty = clampTradeQuantity(quantity, held);
  return (
    <div className="wx-shop-details" data-testid="shop-details">
      <div className="wx-shop-details__name">{item!.name}</div>
      <div className="wx-shop-held" data-testid="shop-held">
        {t("ui.shop.held")} ×{held}
      </div>
      <div className="wx-shop-trade">
        <QuantityStepper
          value={qty}
          min={held > 0 ? 1 : 0}
          max={Math.max(0, held)}
          disabled={pending || held <= 0}
          onChange={onQuantity}
          decreaseLabel={t("ui.shop.decrease")}
          increaseLabel={t("ui.shop.increase")}
          valueLabel={t("ui.shop.quantity")}
        />
      </div>
      <div className="wx-shop-actions">
        <PixelButton
          size="md"
          variant="secondary"
          loading={pending}
          disabled={pending || held <= 0}
          onClick={() => props.onSell(item!, qty)}
          data-testid="shop-sell"
        >
          {t("ui.shop.sell")}
        </PixelButton>
        <PixelButton
          size="md"
          variant="ghost"
          loading={pending}
          disabled={pending || held <= 0}
          onClick={() => props.onUse(item!)}
          data-testid="shop-use"
        >
          {t("ui.shop.use")}
        </PixelButton>
      </div>
    </div>
  );
}
