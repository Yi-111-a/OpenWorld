import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactNode } from "react";
import { useEffect } from "react";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { EventBusProvider } from "../../../hooks/useEventBus";
import { ControlledCharacterProvider } from "../../../hooks/useControlledCharacter";
import { InteractionUiProvider, useInteractionUiState, useInteractionUiActions } from "../../../state/InteractionUiProvider";
import { InteractionPauseProvider } from "../../../state/InteractionPauseProvider";
import { ShopWindow } from "../ShopWindow";

const VENDOR = {
  npcId: "npc1",
  occupation: "茶商",
  goods: [{ goodId: "g1", name: "茶", kind: "consumable", unitPrice: 10, qty: 5, basePrice: 10, effectiveUnitPrice: 8 }],
  buyerGold: 100,
  reputation: { score: 30, tier: "friendly", label: "友好" },
};
const INVENTORY = {
  characterId: "player",
  gold: 100,
  slots: 12,
  items: [{ id: "i1", ownerId: "player", kind: "consumable", name: "饼", qty: 2 }],
};

const getVendor = vi.fn(async () => VENDOR);
const getInventory = vi.fn(async () => INVENTORY);
const buy = vi.fn(async () => ({ ok: true, goldAfter: 92, inventory: [], vendor: VENDOR }));
const sell = vi.fn(async () => ({ ok: true, goldAfter: 103, inventory: [] }));
const useItem = vi.fn(async () => ({ ok: true, needs: { hp: 100, stamina: 100, max: 100 }, inventory: [] }));
vi.mock("../../../services/api-client", () => ({
  apiClient: {
    getVendor: (...a: unknown[]) => getVendor(...(a as [])),
    getInventory: (...a: unknown[]) => getInventory(...(a as [])),
    buy: (...a: unknown[]) => buy(...(a as [])),
    sell: (...a: unknown[]) => sell(...(a as [])),
    useItem: (...a: unknown[]) => useItem(...(a as [])),
  },
}));

class FakeBus {
  private m = new Map<string, Set<(...a: unknown[]) => void>>();
  on(e: string, f: (...a: unknown[]) => void) { (this.m.get(e) ?? this.m.set(e, new Set()).get(e)!).add(f); return this; }
  off(e: string, f: (...a: unknown[]) => void) { this.m.get(e)?.delete(f); return this; }
  emit(e: string, ...a: unknown[]) { this.m.get(e)?.forEach((f) => f(...a)); return true; }
}

// Mirrors the production mounting in ModalLayer: the ShopWindow exists only
// while mode === "shop".
function ShopHarness() {
  const { mode, activeVendorId } = useInteractionUiState();
  const { openShop } = useInteractionUiActions();
  useEffect(() => { openShop("npc1"); }, [openShop]);
  return (
    <div>
      <div data-testid="mode">{mode}</div>
      {mode === "shop" && activeVendorId ? <ShopWindow vendorId={activeVendorId} /> : null}
    </div>
  );
}

function setup(bus: FakeBus) {
  (window as unknown as { __WX_CONTROL__?: unknown }).__WX_CONTROL__ = { id: "player" };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrap = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <EventBusProvider eventBus={bus as never}>
        <ControlledCharacterProvider>
          <InteractionUiProvider>
            <InteractionPauseProvider>{children}</InteractionPauseProvider>
          </InteractionUiProvider>
        </ControlledCharacterProvider>
      </EventBusProvider>
    </QueryClientProvider>
  );
  return render(<ShopHarness />, { wrapper: wrap });
}

beforeEach(() => {
  getVendor.mockClear();
  getInventory.mockClear();
  buy.mockClear();
  sell.mockClear();
  useItem.mockClear();
});

async function selectGood() {
  await waitFor(() => expect(screen.getByTestId("shop-goods-row")).toBeEnabled());
  act(() => fireEvent.click(screen.getByTestId("shop-goods-row")));
  await waitFor(() => expect(screen.getByTestId("shop-buy")).toBeInTheDocument());
}
async function selectItem() {
  await waitFor(() => expect(screen.getByTestId("shop-inventory-row")).toBeInTheDocument());
  act(() => fireEvent.click(screen.getByTestId("shop-inventory-row")));
  await waitFor(() => expect(screen.getByTestId("shop-sell")).toBeInTheDocument());
}

describe("ShopWindow (Phase 5B selection-driven trade)", () => {
  it("renders vendor goods, inventory, gold and reputation", async () => {
    setup(new FakeBus());
    await waitFor(() => expect(screen.getByTestId("shop-goods-row")).toBeInTheDocument());
    expect(screen.getByTestId("shop-inventory-row")).toBeInTheDocument();
    expect(screen.getByTestId("shop-gold").textContent).toContain("100");
    expect(screen.getByTestId("shop-reputation").textContent).toContain("友好");
  });

  it("shows reputation pricing (base price + delta + effective) on a selected good", async () => {
    setup(new FakeBus());
    await selectGood();
    expect(screen.getByTestId("shop-base-price").textContent).toContain("10");
    expect(screen.getByTestId("shop-rep-delta").textContent).toBe("-2"); // 8 − 10
    expect(screen.getByTestId("shop-unit-price").textContent).toContain("8");
    expect(screen.getByTestId("shop-total").textContent).toContain("8"); // qty 1 × 8
  });

  it("buy uses the selected good + chosen quantity (server is authoritative)", async () => {
    setup(new FakeBus());
    await selectGood();
    // bump quantity 1 → 3 via the stepper, total tracks effective price.
    act(() => fireEvent.click(screen.getByLabelText("ui.shop.increase")));
    act(() => fireEvent.click(screen.getByLabelText("ui.shop.increase")));
    expect(screen.getByTestId("shop-total").textContent).toContain("24"); // 3 × 8
    act(() => fireEvent.click(screen.getByTestId("shop-buy")));
    await waitFor(() => expect(buy).toHaveBeenCalledWith("player", "npc1", "g1", 3));
  });

  it("sell and use act on the selected item keyed on name+kind", async () => {
    setup(new FakeBus());
    await selectItem();
    act(() => fireEvent.click(screen.getByTestId("shop-sell")));
    await waitFor(() => expect(sell).toHaveBeenCalledWith("player", "npc1", "饼", "consumable", 1));
    act(() => fireEvent.click(screen.getByTestId("shop-use")));
    await waitFor(() => expect(useItem).toHaveBeenCalledWith("player", "饼", "consumable"));
  });

  it("freezes the world on open and resumes on close (pause lease)", async () => {
    const bus = new FakeBus();
    const freeze: boolean[] = [];
    bus.on("dialogue_active", (v) => freeze.push(v as boolean));
    setup(bus);
    await waitFor(() => expect(screen.getByTestId("shop-window")).toBeInTheDocument());
    expect(freeze).toEqual([true]);
    act(() => fireEvent.click(screen.getByTestId("shop-close")));
    await waitFor(() => expect(screen.queryByTestId("shop-window")).not.toBeInTheDocument());
    expect(freeze).toEqual([true, false]);
    expect(screen.getByTestId("mode").textContent).toBe("exploring");
  });

  it("a recoverable error keeps the shop open; an out-of-range error closes it", async () => {
    buy.mockResolvedValueOnce({ ok: false, code: "insufficient_gold" } as never);
    const bus = new FakeBus();
    setup(bus);
    await selectGood();
    act(() => fireEvent.click(screen.getByTestId("shop-buy")));
    await waitFor(() => expect(buy).toHaveBeenCalled());
    expect(screen.getByTestId("shop-window")).toBeInTheDocument(); // stayed open

    buy.mockResolvedValueOnce({ ok: false, code: "out_of_range" } as never);
    act(() => fireEvent.click(screen.getByTestId("shop-buy")));
    await waitFor(() => expect(screen.queryByTestId("shop-window")).not.toBeInTheDocument());
    expect(screen.getByTestId("mode").textContent).toBe("exploring");
  });

  it("closes when control switches to another character", async () => {
    const bus = new FakeBus();
    setup(bus);
    await waitFor(() => expect(screen.getByTestId("shop-window")).toBeInTheDocument());
    act(() => bus.emit("control_changed", { characterId: "other" }));
    await waitFor(() => expect(screen.queryByTestId("shop-window")).not.toBeInTheDocument());
  });
});
