// Lift a raw QuestInfo + the controlled character's inventory into a
// QuestViewModel (Phase 6). Pure — no React, no IO. The adapter NEVER
// fabricates a missing field:
//   - itemName / targetId stay null when the server omitted them
//   - rewardGold stays null when the server returned 0 (so UI hides the slot)
//   - progressText is always null in this server version (no quantity field)

import type { InventoryInfo, QuestInfo } from "../../types/api";
import {
  completionHintFor,
  presentationStateFor,
} from "./quest-derived-state";
import type { QuestViewModel } from "./quest-types";
import { objectiveTextFor, type Translate } from "./quest-utils";

export interface AdapterDeps {
  t: Translate;
  inventory: InventoryInfo | null | undefined;
  /** Optional: resolve a character id → display name for "deliver" / "talk".
   * If absent or returns null, the raw id is shown. */
  resolveCharName?: (id: string) => string | null;
}

export function toQuestViewModel(
  quest: QuestInfo,
  deps: AdapterDeps,
): QuestViewModel {
  const itemName = quest.itemName?.trim() ? quest.itemName : null;
  const targetId = quest.targetId?.trim() ? quest.targetId : null;
  const rewardGold =
    typeof quest.rewardGold === "number" && quest.rewardGold > 0
      ? quest.rewardGold
      : null;
  const hint = completionHintFor(quest, { inventory: deps.inventory });
  const presentationState = presentationStateFor(quest.status, hint);
  return {
    id: quest.id,
    giverId: quest.giverId,
    type: quest.type,
    title: quest.title,
    description: quest.description,
    itemName,
    targetId,
    rewardGold,
    serverStatus: quest.status,
    presentationState,
    objectiveText: objectiveTextFor(quest, deps.t, deps.resolveCharName),
    progressText: null, // No quantity field exists on the server today.
    completionHint: hint,
  };
}

export function toQuestViewModels(
  quests: ReadonlyArray<QuestInfo>,
  deps: AdapterDeps,
): QuestViewModel[] {
  return quests.map((q) => toQuestViewModel(q, deps));
}
