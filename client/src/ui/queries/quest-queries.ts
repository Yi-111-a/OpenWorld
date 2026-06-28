import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../services/api-client";
import { queryKeys } from "./query-keys";

// Controlled character quests (read-only this phase). Fetched on character
// switch. No accept/complete/abandon mutations here.
export function useQuests(characterId: string | null) {
  return useQuery({
    queryKey: queryKeys.quests(characterId ?? "none"),
    queryFn: () => apiClient.getQuests(characterId as string),
    enabled: !!characterId,
    staleTime: 10_000,
    refetchInterval: characterId ? 20_000 : false,
  });
}
