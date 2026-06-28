import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../services/api-client";
import { queryKeys } from "../queries/query-keys";

// Vendor + reputation reads for the shop (Phase 5). Both keys include BOTH ids
// so a control/vendor switch never serves stale buyer-specific prices.

/**
 * Fetch a vendor's goods + reputation-adjusted prices for a specific buyer.
 * A non-vendor NPC returns 404 (api-client throws) → `isError` is true and the
 * caller treats it as "no shop" without surfacing a failure. `retry:false`
 * because a 404 is a definitive answer, not a transient error.
 */
export function useVendor(vendorId: string | null, buyerId: string | null) {
  const enabled = !!vendorId && !!buyerId && vendorId !== buyerId;
  return useQuery({
    queryKey: queryKeys.vendor(vendorId ?? "none", buyerId ?? "none"),
    queryFn: () => apiClient.getVendor(vendorId as string, buyerId as string),
    enabled,
    retry: false,
    staleTime: 5_000,
  });
}

/**
 * Standalone reputation read. The vendor payload already embeds `reputation`
 * when a buyerId is supplied, so the shop prefers that; this hook is the
 * fallback for surfaces that have no vendor payload.
 */
export function useReputation(holderId: string | null, towardId: string | null) {
  const enabled = !!holderId && !!towardId && holderId !== towardId;
  return useQuery({
    queryKey: queryKeys.reputation(holderId ?? "none", towardId ?? "none"),
    queryFn: () => apiClient.getReputation(holderId as string, towardId as string),
    enabled,
    retry: false,
    staleTime: 5_000,
  });
}
