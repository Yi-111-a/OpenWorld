// Quest accept / complete mutations (Phase 6). The server response is the ONLY
// source of truth: these never optimistically mutate quests, gold, or
// inventory. On success they invalidate exactly the query keys the change can
// affect; on failure they bubble the structured result up so the caller can
// show an error toast that keeps the dialogue session open.
//
// api-client acceptQuest / completeQuest do NOT throw on a gameplay failure —
// they resolve with `{ ok: false, code }`. So `onSuccess` fires for both;
// we only invalidate when `ok` is true.

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../services/api-client";
import { queryKeys } from "../queries/query-keys";
import type { QuestActionResult } from "../../types/api";

export interface QuestActionVars {
  questId: string;
}

export function useAcceptQuest(characterId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ["quest", "accept", characterId ?? "none"],
    mutationFn: async (vars: QuestActionVars): Promise<QuestActionResult> => {
      if (!characterId) {
        return { ok: false, code: "not_controlled", error: "no controlled character" };
      }
      return apiClient.acceptQuest(vars.questId, characterId);
    },
    onSuccess: (res) => {
      if (!res.ok || !characterId) return;
      qc.invalidateQueries({ queryKey: queryKeys.quests(characterId) });
    },
  });
}

export function useCompleteQuest(characterId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ["quest", "complete", characterId ?? "none"],
    mutationFn: async (vars: QuestActionVars): Promise<QuestActionResult> => {
      if (!characterId) {
        return { ok: false, code: "not_controlled", error: "no controlled character" };
      }
      return apiClient.completeQuest(vars.questId, characterId);
    },
    onSuccess: (res) => {
      if (!res.ok || !characterId) return;
      // Gold lives inside InventoryInfo; quests/inventory both need refreshing.
      qc.invalidateQueries({ queryKey: queryKeys.quests(characterId) });
      qc.invalidateQueries({ queryKey: queryKeys.inventory(characterId) });
    },
  });
}
