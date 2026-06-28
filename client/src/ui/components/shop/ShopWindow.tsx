import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { NineSliceFrame } from "../primitives/NineSliceFrame";
import { PixelButton } from "../primitives/PixelButton";
import { useToast } from "../primitives";
import { useControlledCharacterId } from "../../hooks/useControlledCharacter";
import { useEventBus } from "../../hooks/useEventBus";
import { useInteractionUiActions } from "../../state/InteractionUiProvider";
import { useInteractionPause } from "../../state/InteractionPauseProvider";
import { useInventory } from "../../queries/inventory-queries";
import { useVendor } from "../../shop/shop-query-hooks";
import { useBuy, useSell, useUseItem } from "../../shop/shop-mutations";
import { effectiveUnitPrice, maxBuyQuantity } from "../../shop/shop-selection-state";
import { shopErrorI18nKey, shopErrorClosesWindow } from "../../shop/shop-errors";
import type { BuyResult, UseItemResult, VendorGoodInfo, InventoryItemInfo } from "../../../types/api";
import "./ShopWindow.css";

const FRAME = worldxWoodAssets.shop.shopWindowFrame;

// Phase 5A ShopWindow: a functional wood shop exercising the FULL trade API
// (buy / sell / use-item + reputation pricing) end to end. All authoritative
// data comes from React Query; nothing here mutates gold/inventory locally. The
// fully responsive two-column wood layout is layered on in Phase 5B.
//
// The window OWNS its world-pause lease for its whole lifetime (mount→unmount),
// so the world stays frozen while it is open and resumes only once it closes —
// and the dialogue→shop handoff never resumes a frame (the dialogue lease is
// still held when this acquires).
export interface ShopWindowProps {
  vendorId: string;
}

export function ShopWindow({ vendorId }: ShopWindowProps) {
  const { t } = useTranslation();
  const buyerId = useControlledCharacterId();
  const { closeShop } = useInteractionUiActions();
  const pause = useInteractionPause();
  const bus = useEventBus();
  const { toast } = useToast();

  const vendor = useVendor(vendorId, buyerId);
  const inventory = useInventory(buyerId);
  const buy = useBuy(buyerId);
  const sell = useSell(buyerId);
  const useItemM = useUseItem(buyerId);

  // Own the pause lease for the window's lifetime.
  useEffect(() => {
    pause.acquire("shop");
    return () => pause.release("shop");
  }, [pause]);

  // Close on a control switch or a map change (trade partners no longer valid).
  const buyerAtOpen = useRef(buyerId);
  useEffect(() => {
    if (buyerId !== buyerAtOpen.current || !buyerId) closeShop();
  }, [buyerId, closeShop]);
  useEffect(() => {
    const onMap = () => closeShop();
    bus.on("map_changed", onMap);
    return () => {
      bus.off("map_changed", onMap);
    };
  }, [bus, closeShop]);

  const pending = buy.isPending || sell.isPending || useItemM.isPending;

  const handle = useCallback(
    (res: BuyResult | UseItemResult, successKey: string, vars: Record<string, unknown>) => {
      if (res.ok) {
        toast({ variant: "success", title: t(successKey, vars) });
        return;
      }
      toast({ variant: "error", title: t(shopErrorI18nKey(res.code)) });
      if (shopErrorClosesWindow(res.code)) closeShop();
    },
    [toast, t, closeShop],
  );

  const onBuy = (good: VendorGoodInfo) =>
    buy.mutate(
      { npcId: vendorId, goodId: good.goodId, qty: 1 },
      { onSuccess: (res) => handle(res, "ui.shop.boughtToast", { name: good.name }) },
    );
  const onSell = (item: InventoryItemInfo) =>
    sell.mutate(
      { npcId: vendorId, itemName: item.name, itemKind: item.kind, qty: 1 },
      { onSuccess: (res) => handle(res, "ui.shop.soldToast", { name: item.name }) },
    );
  const onUse = (item: InventoryItemInfo) =>
    useItemM.mutate(
      { itemName: item.name, itemKind: item.kind },
      { onSuccess: (res) => handle(res, "ui.shop.usedToast", { name: item.name }) },
    );

  const goods = vendor.data?.goods ?? [];
  const items = inventory.data?.items ?? [];
  const gold = inventory.data?.gold ?? vendor.data?.buyerGold ?? 0;
  const reputation = vendor.data?.reputation ?? null;

  return (
    <div className="wx-shop-root" data-testid="shop-window">
      {/* Backdrop swallows map clicks so the frozen world is not interactable. */}
      <div
        className="wx-shop-backdrop"
        aria-hidden="true"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      />
      <NineSliceFrame
        asset={FRAME}
        fallbackVariant="wood"
        className="wx-shop-window"
        contentPadding={20}
        role="dialog"
        aria-label={t("ui.shop.title")}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="wx-shop-header">
          <div className="wx-shop-header__id">
            <span className="wx-shop-occupation">
              {vendor.data?.occupation || t("ui.shop.merchant")}
            </span>
            {reputation && (
              <span className={`wx-shop-rep wx-shop-rep--${reputation.tier}`} data-testid="shop-reputation">
                {reputation.label}
              </span>
            )}
          </div>
          <div className="wx-shop-gold" data-testid="shop-gold">
            🪙 {gold}
          </div>
        </header>

        <div className="wx-shop-cols">
          {/* Goods (buy) */}
          <section className="wx-shop-col" aria-label={t("ui.shop.goods")}>
            <h3 className="wx-shop-col__title">{t("ui.shop.goods")}</h3>
            <div className="wx-shop-list" data-testid="shop-goods-list">
              {vendor.isLoading && <p className="wx-shop-state">{t("ui.shop.loading")}</p>}
              {vendor.isError && <p className="wx-shop-state">{t("ui.shop.errors.vendorGone")}</p>}
              {vendor.isSuccess && goods.length === 0 && (
                <p className="wx-shop-state">{t("ui.shop.noGoods")}</p>
              )}
              {goods.map((good) => {
                const price = effectiveUnitPrice(good);
                const affordable = maxBuyQuantity(good, gold) > 0;
                return (
                  <div className="wx-shop-row" key={good.goodId} data-testid="shop-goods-row">
                    <div className="wx-shop-row__main">
                      <span className="wx-shop-row__name">{good.name}</span>
                      <span className="wx-shop-row__meta">
                        🪙 {price} · {t("ui.shop.stock")} {good.qty}
                      </span>
                    </div>
                    <PixelButton
                      size="sm"
                      variant="primary"
                      disabled={pending || !affordable || good.qty <= 0}
                      onClick={() => onBuy(good)}
                      data-testid="shop-buy"
                    >
                      {t("ui.shop.buy")}
                    </PixelButton>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Inventory (sell / use) */}
          <section className="wx-shop-col" aria-label={t("ui.shop.inventory")}>
            <h3 className="wx-shop-col__title">{t("ui.shop.inventory")}</h3>
            <div className="wx-shop-list" data-testid="shop-inventory-list">
              {inventory.isLoading && <p className="wx-shop-state">{t("ui.shop.loading")}</p>}
              {inventory.isSuccess && items.length === 0 && (
                <p className="wx-shop-state">{t("ui.shop.emptyBag")}</p>
              )}
              {items.map((item) => (
                <div className="wx-shop-row" key={item.id} data-testid="shop-inventory-row">
                  <div className="wx-shop-row__main">
                    <span className="wx-shop-row__name">{item.name}</span>
                    <span className="wx-shop-row__meta">×{item.qty}</span>
                  </div>
                  <div className="wx-shop-row__actions">
                    <PixelButton
                      size="sm"
                      variant="secondary"
                      disabled={pending || item.qty <= 0}
                      onClick={() => onSell(item)}
                      data-testid="shop-sell"
                    >
                      {t("ui.shop.sell")}
                    </PixelButton>
                    <PixelButton
                      size="sm"
                      variant="ghost"
                      disabled={pending || item.qty <= 0}
                      onClick={() => onUse(item)}
                      data-testid="shop-use"
                    >
                      {t("ui.shop.use")}
                    </PixelButton>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>

        <footer className="wx-shop-footer">
          <PixelButton size="md" variant="ghost" onClick={() => closeShop()} data-testid="shop-close">
            {t("ui.shop.close")}
          </PixelButton>
        </footer>
      </NineSliceFrame>
    </div>
  );
}
