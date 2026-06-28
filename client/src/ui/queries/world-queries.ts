import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../services/api-client";
import { queryKeys } from "./query-keys";

// World info changes rarely; a longer staleTime avoids needless refetches.
export function useWorldInfo() {
  return useQuery({
    queryKey: queryKeys.world,
    queryFn: () => apiClient.getWorldInfo(),
    staleTime: 60_000,
  });
}
