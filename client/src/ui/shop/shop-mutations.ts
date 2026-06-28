import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../services/api-client";
import { queryKeys } from "../queries/query-keys";
import type { BuyResult, UseItemResult } from "../../types/api";

// Trade + use-item mutations (Phase 5). The server response is the ONLY source
// of truth: these never optimistically mutate gold/inventory/quests. On a
// successful transaction they invalidate exactly the queries the change can
// affect (§20: a trade can complete a fetch/deliver quest; a use-item changes
// needs), so derived UI re-reads authoritative state.
//
// api-client buy/sell/useItem do NOT throw on a gameplay failure — they resolve
// with `{ ok:false, code }`. So `onSuccess` fires for both; we only invalidate
// when `ok` is true. The caller inspects the returned result for toasts.

export function useBuy(buyerId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { npcId: string; goodId: string; qty: number }): Promise<BuyResult> =>
      apiClient.buy(buyerId as string, vars.npcId, vars.goodId, vars.qty),
    onSuccess: (res, vars) => {
      if (!res.ok || !buyerId) return;
      qc.invalidateQueries({ queryKey: queryKeys.vendor(vars.npcId, buyerId) });
      qc.invalidateQueries({ queryKey: queryKeys.inventory(buyerId) });
      qc.invalidateQueries({ queryKey: queryKeys.quests(buyerId) });
    },
  });
}

export function useSell(sellerId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { npcId: string; itemName: string; itemKind: string; qty: number }): Promise<BuyResult> =>
      apiClient.sell(sellerId as string, vars.npcId, vars.itemName, vars.itemKind, vars.qty),
    onSuccess: (res, vars) => {
      if (!res.ok || !sellerId) return;
      qc.invalidateQueries({ queryKey: queryKeys.vendor(vars.npcId, sellerId) });
      qc.invalidateQueries({ queryKey: queryKeys.inventory(sellerId) });
      qc.invalidateQueries({ queryKey: queryKeys.quests(sellerId) });
    },
  });
}

export function useUseItem(characterId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { itemName: string; itemKind: string }): Promise<UseItemResult> =>
      apiClient.useItem(characterId as string, vars.itemName, vars.itemKind),
    onSuccess: (res) => {
      if (!res.ok || !characterId) return;
      qc.invalidateQueries({ queryKey: queryKeys.inventory(characterId) });
      qc.invalidateQueries({ queryKey: queryKeys.needs(characterId) });
      qc.invalidateQueries({ queryKey: queryKeys.quests(characterId) });
    },
  });
}
