import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactNode } from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { queryKeys } from "../../queries/query-keys";
import { useBuy, useSell, useUseItem } from "../../shop/shop-mutations";
import { useCompleteQuest, useAcceptQuest } from "../quest-mutations";

// §20 / §26 cross-feature contract: a trade or use-item can change quest state,
// and completing a quest changes gold + inventory. Each mutation must invalidate
// exactly the queries its server change can affect — never optimistically mutate.

const buy = vi.fn(async () => ({ ok: true }));
const sell = vi.fn(async () => ({ ok: true }));
const useItem = vi.fn(async () => ({ ok: true }));
const acceptQuest = vi.fn(async () => ({ ok: true }));
const completeQuest = vi.fn(async () => ({ ok: true }));
vi.mock("../../services/api-client", () => ({
  apiClient: {
    buy: (...a: unknown[]) => buy(...(a as [])),
    sell: (...a: unknown[]) => sell(...(a as [])),
    useItem: (...a: unknown[]) => useItem(...(a as [])),
    acceptQuest: (...a: unknown[]) => acceptQuest(...(a as [])),
    completeQuest: (...a: unknown[]) => completeQuest(...(a as [])),
  },
}));

const ID = "c1";

function harness() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const keys: unknown[][] = [];
  vi.spyOn(qc, "invalidateQueries").mockImplementation((arg) => {
    keys.push((arg as { queryKey: unknown[] }).queryKey);
    return Promise.resolve();
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { qc, keys, wrapper };
}

function has(keys: unknown[][], target: readonly unknown[]): boolean {
  return keys.some((k) => JSON.stringify(k) === JSON.stringify(target));
}

beforeEach(() => {
  buy.mockClear();
  sell.mockClear();
  useItem.mockClear();
  acceptQuest.mockClear();
  completeQuest.mockClear();
});

describe("cross-feature invalidation", () => {
  it("buy refreshes vendor + inventory + quests", async () => {
    const { keys, wrapper } = harness();
    const { result } = renderHook(() => useBuy(ID), { wrapper });
    await result.current.mutateAsync({ npcId: "npc", goodId: "g1", qty: 1 });
    await waitFor(() => expect(has(keys, queryKeys.quests(ID))).toBe(true));
    expect(has(keys, queryKeys.vendor("npc", ID))).toBe(true);
    expect(has(keys, queryKeys.inventory(ID))).toBe(true);
  });

  it("sell refreshes vendor + inventory + quests", async () => {
    const { keys, wrapper } = harness();
    const { result } = renderHook(() => useSell(ID), { wrapper });
    await result.current.mutateAsync({ npcId: "npc", itemName: "茶", itemKind: "consumable", qty: 1 });
    await waitFor(() => expect(has(keys, queryKeys.quests(ID))).toBe(true));
    expect(has(keys, queryKeys.vendor("npc", ID))).toBe(true);
    expect(has(keys, queryKeys.inventory(ID))).toBe(true);
  });

  it("use-item refreshes inventory + needs + quests", async () => {
    const { keys, wrapper } = harness();
    const { result } = renderHook(() => useUseItem(ID), { wrapper });
    await result.current.mutateAsync({ itemName: "酒", itemKind: "consumable" });
    await waitFor(() => expect(has(keys, queryKeys.quests(ID))).toBe(true));
    expect(has(keys, queryKeys.inventory(ID))).toBe(true);
    expect(has(keys, queryKeys.needs(ID))).toBe(true);
  });

  it("quest complete refreshes quests + inventory (gold lives in inventory)", async () => {
    const { keys, wrapper } = harness();
    const { result } = renderHook(() => useCompleteQuest(ID), { wrapper });
    await result.current.mutateAsync({ questId: "q1" });
    await waitFor(() => expect(has(keys, queryKeys.quests(ID))).toBe(true));
    expect(has(keys, queryKeys.inventory(ID))).toBe(true);
  });

  it("quest accept refreshes quests", async () => {
    const { keys, wrapper } = harness();
    const { result } = renderHook(() => useAcceptQuest(ID), { wrapper });
    await result.current.mutateAsync({ questId: "q1" });
    await waitFor(() => expect(has(keys, queryKeys.quests(ID))).toBe(true));
  });
});
