import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../services/api-client";
import { queryKeys } from "./query-keys";

// Controlled character profile (name, role/occupation, state). Disabled when no
// character is controlled; no keepPreviousData, so switching never shows the
// previous character's profile.
export function useCharacterDetail(characterId: string | null) {
  return useQuery({
    queryKey: queryKeys.character(characterId ?? "none"),
    queryFn: () => apiClient.getCharacterDetail(characterId as string),
    enabled: !!characterId,
    staleTime: 30_000,
  });
}
