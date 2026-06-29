// Pure helpers for rendering quest labels (Phase 6). No React; no IO. Lifted out
// of the adapter so the same helper is used by the QuestJournal, the
// QuestTracker, and the DialogueQuestSummary.

import type { QuestInfo } from "../../types/api";
import type { QuestViewModel } from "./quest-types";

export type Translate = (key: string) => string;

/**
 * Short objective sentence. The verb is i18n; the noun is the literal server
 * `itemName` or the resolved target name (never re-translated, never invented).
 */
export function objectiveTextFor(
  quest: Pick<QuestInfo, "type" | "itemName" | "targetId">,
  t: Translate,
  resolveCharName?: (id: string) => string | null,
): string {
  switch (quest.type) {
    case "fetch":
      // "Fetch <item>" / "采办 <item>" — no number even if title contains one.
      return quest.itemName
        ? `${t("ui.quest.type.fetch")} · ${quest.itemName}`
        : t("ui.quest.type.fetch");
    case "deliver": {
      const targetName =
        (quest.targetId && resolveCharName ? resolveCharName(quest.targetId) : null) ??
        quest.targetId ?? null;
      const base = quest.itemName
        ? `${t("ui.quest.type.deliver")} · ${quest.itemName}`
        : t("ui.quest.type.deliver");
      return targetName ? `${base} → ${targetName}` : base;
    }
    case "talk": {
      const targetName =
        (quest.targetId && resolveCharName ? resolveCharName(quest.targetId) : null) ??
        quest.targetId ?? null;
      return targetName
        ? `${t("ui.quest.type.talk")} · ${targetName}`
        : t("ui.quest.type.talk");
    }
    default:
      return t("ui.quest.type." + (quest as { type: string }).type);
  }
}

/** Sort quests for display: ready_to_complete first, then in_progress, then
 * completed; within a bucket, alphabetical by title for stability. */
export function sortViewModelsForJournal(
  list: ReadonlyArray<QuestViewModel>,
): QuestViewModel[] {
  const rank: Record<QuestViewModel["presentationState"], number> = {
    ready_to_complete: 0,
    in_progress: 1,
    offered: 2,
    completed: 3,
  };
  return [...list].sort((a, b) => {
    const r = rank[a.presentationState] - rank[b.presentationState];
    if (r !== 0) return r;
    return a.title.localeCompare(b.title);
  });
}
