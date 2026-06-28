import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../services/api-client";
import { useEventBus } from "../hooks/useEventBus";
import { queryKeys } from "./query-keys";

// Controlled character HP/stamina. Polls every 2s — this single query REPLACES
// the legacy NeedsHud's 2s poll (we must not run both). Server-side changes
// (AI counter-attacks, stamina decay) are picked up by this poll.
//
// CRITICAL: it re-broadcasts `needs_update` to the Phaser scene, exactly as the
// legacy NeedsHud did, so the scene's stamina-gated running keeps working.
export function useNeeds(characterId: string | null) {
  const bus = useEventBus();
  const query = useQuery({
    queryKey: queryKeys.needs(characterId ?? "none"),
    queryFn: () => apiClient.getNeeds(characterId as string),
    enabled: !!characterId,
    refetchInterval: characterId ? 2000 : false,
    staleTime: 1000,
  });

  const hp = query.data?.hp;
  const stamina = query.data?.stamina;
  useEffect(() => {
    if (characterId && hp != null && stamina != null) {
      bus.emit("needs_update", { characterId, hp, stamina });
    }
  }, [bus, characterId, hp, stamina]);

  return query;
}
