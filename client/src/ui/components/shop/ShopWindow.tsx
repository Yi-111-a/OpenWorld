import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { NineSliceFrame } from "../primitives/NineSliceFrame";
import { PixelButton } from "../primitives/PixelButton";
import { PixelTabs } from "../primitives/PixelTabs";
import { useToast } from "../primitives";
import { useControlledCharacterId } from "../../hooks/useControlledCharacter";
import { useEventBus } from "../../hooks/useEventBus";
import { useInteractionUiActions } from "../../state/InteractionUiProvider";
import { useInteractionPause } from "../../state/InteractionPauseProvider";
import { useInventory } from "../../queries/inventory-queries";
import { useVendor } from "../../shop/shop-query-hooks";
import { useBuy, useSell, useUseItem } from "../../shop/shop-mutations";
import {
  shopSelectionReducer,
  initialShopSelection,
} from "../../shop/shop-selection-state";
import { inventoryItemKey } from "../../shop/shop-types";
import { shopErrorI18nKey, shopErrorClosesWindow } from "../../shop/shop-errors";
import type { BuyResult, UseItemResult, VendorGoodInfo, InventoryItemInfo } from "../../../types/api";
import { ShopHeader } from "./ShopHeader";
import { GoodsList } from "./GoodsList";
import { InventoryGrid } from "./InventoryGrid";
import { ShopDetailsPanel } from "./ShopDetailsPanel";
import "./ShopWindow.css";

const FRAME = worldxWoodAssets.shop.shopWindowFrame;

/** True on narrow viewports (≤768px) → tabbed goods/inventory. matchMedia is
 * stubbed to false in jsdom, so component tests exercise the desktop layout. */
function useIsNarrow(): boolean {
  const [narrow, setNarrow] = useState(
    () => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(max-width: 768px)").matches,
  );
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(max-width: 768px)");
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return narrow;
}

// Responsive wood ShopWindow (Phase 5B). A selection-driven shop: pick a vendor
// good or a bag item, set a quantity bounded by real stock/affordability/
// holdings, then buy/sell/use. Authoritative data is React Query only; this
// never mutates gold/inventory locally. Owns its world-pause lease for its
// lifetime. The full two-column layout collapses to tabs at ≤768px.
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
  const narrow = useIsNarrow();

  const vendor = useVendor(vendorId, buyerId);
  const inventory = useInventory(buyerId);
  const buy = useBuy(buyerId);
  const sell = useSell(buyerId);
  const useItemM = useUseItem(buyerId);

  const [sel, dispatch] = useReducer(shopSelectionReducer, initialShopSelection);
  const [tab, setTab] = useState<"goods" | "inventory">("goods");

  // Own the pause lease for the window's lifetime.
  useEffect(() => {
    pause.acquire("shop");
    return () => pause.release("shop");
  }, [pause]);

  // Close on a control switch or a map change.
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

  const goods = useMemo(() => vendor.data?.goods ?? [], [vendor.data]);
  const items = useMemo(() => inventory.data?.items ?? [], [inventory.data]);
  const gold = inventory.data?.gold ?? vendor.data?.buyerGold ?? 0;
  const reputation = vendor.data?.reputation ?? null;

  // Resolve the current selection against LIVE data; a sold-out/sold item
  // simply yields no selection (panel falls back to the hint).
  const selectedGood = sel.source === "vendor" && sel.goodId
    ? goods.find((g) => g.goodId === sel.goodId) ?? null
    : null;
  const selectedItem = sel.source === "inventory" && sel.itemKey
    ? items.find((i) => inventoryItemKey(i) === sel.itemKey) ?? null
    : null;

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

  const onBuy = (good: VendorGoodInfo, qty: number) =>
    buy.mutate(
      { npcId: vendorId, goodId: good.goodId, qty },
      { onSuccess: (res) => handle(res, "ui.shop.boughtToast", { name: good.name }) },
    );
  const onSell = (item: InventoryItemInfo, qty: number) =>
    sell.mutate(
      { npcId: vendorId, itemName: item.name, itemKind: item.kind, qty },
      { onSuccess: (res) => handle(res, "ui.shop.soldToast", { name: item.name }) },
    );
  const onUse = (item: InventoryItemInfo) =>
    useItemM.mutate(
      { itemName: item.name, itemKind: item.kind },
      { onSuccess: (res) => handle(res, "ui.shop.usedToast", { name: item.name }) },
    );

  const goodsList = (
    <GoodsList
      goods={goods}
      selectedGoodId={sel.source === "vendor" ? sel.goodId : null}
      onSelect={(goodId) => dispatch({ type: "selectGood", goodId })}
      loading={vendor.isLoading}
      error={vendor.isError}
    />
  );
  const inventoryGrid = (
    <InventoryGrid
      items={items}
      selectedItemKey={sel.source === "inventory" ? sel.itemKey : null}
      onSelect={(itemKey) => dispatch({ type: "selectItem", itemKey })}
      loading={inventory.isLoading}
    />
  );

  return (
    <div className="wx-shop-root" data-testid="shop-window" data-narrow={narrow || undefined}>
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
        <ShopHeader occupation={vendor.data?.occupation} gold={gold} reputation={reputation} />

        {narrow ? (
          <PixelTabs
            aria-label={t("ui.shop.title")}
            value={tab}
            onChange={(id) => setTab(id as "goods" | "inventory")}
            items={[
              { id: "goods", label: t("ui.shop.goods"), content: goodsList },
              { id: "inventory", label: t("ui.shop.inventory"), content: inventoryGrid },
            ]}
          />
        ) : (
          <div className="wx-shop-cols">
            {goodsList}
            {inventoryGrid}
          </div>
        )}

        <ShopDetailsPanel
          good={selectedGood}
          item={selectedItem}
          gold={gold}
          quantity={sel.quantity}
          onQuantity={(n) => dispatch({ type: "setQuantity", quantity: n })}
          pending={pending}
          onBuy={onBuy}
          onSell={onSell}
          onUse={onUse}
        />

        <footer className="wx-shop-footer">
          <PixelButton size="md" variant="ghost" onClick={() => closeShop()} data-testid="shop-close">
            {t("ui.shop.close")}
          </PixelButton>
        </footer>
      </NineSliceFrame>
    </div>
  );
}
