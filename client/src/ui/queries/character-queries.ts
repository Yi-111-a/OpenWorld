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

// All characters (name / role / emotion / action / world position). The single
// authoritative source the anchor card and proximity model look up by id —
// selection itself holds only an id, never character data (Phase 3).
export function useCharactersList() {
  return useQuery({
    queryKey: queryKeys.characters,
    queryFn: () => apiClient.getCharacters(),
    staleTime: 5_000,
  });
}
