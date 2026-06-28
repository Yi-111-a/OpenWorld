import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../services/api-client";
import { queryKeys } from "./query-keys";

// Controlled character inventory + gold. Fetched on character switch. No
// buy/sell mutation in this phase — those will invalidate this key in a later
// phase. A modest refetch interval reflects server-side gold changes (e.g. AI
// trades) without a tight poll.
export function useInventory(characterId: string | null) {
  return useQuery({
    queryKey: queryKeys.inventory(characterId ?? "none"),
    queryFn: () => apiClient.getInventory(characterId as string),
    enabled: !!characterId,
    staleTime: 5_000,
    refetchInterval: characterId ? 15_000 : false,
  });
}
