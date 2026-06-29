// Pure builder that turns the quests-by-this-NPC slice into dialogue options
// (Phase 6). The dialogue enrichment layer calls this; the box renders
// whatever options come out. The builder NEVER:
//   - fabricates an option without a backing quest id;
//   - silently picks the first quest when several are available — multi-quest
//     NPCs surface a chooser instead;
//   - re-offers completion for `completed` quests;
//   - emits anything for an NPC that has no relevant quests.

import type { DialogueOption } from "../dialogue/dialogue-types";
import type { QuestViewModel } from "./quest-types";

export type Translate = (key: string) => string;

export interface QuestOptionInputs {
  offered: ReadonlyArray<QuestViewModel>;
  accepted: ReadonlyArray<QuestViewModel>;
  canActOnQuests: boolean;
}

/**
 * Build the option list for a live `player_active` session with `npcId`.
 *
 * Rules:
 *   - At least one offered quest → one "ask about commission" option PER quest
 *     (no silent first-match). The label includes the title so the player
 *     knows which quest they're asking about.
 *   - Accepted quests with this NPC (giver) → "report back" PER quest.
 *     Completion adjudication is server-side; we always offer the option but
 *     mark it possibly-ready when the derived hint says so.
 *   - `leave` always appears last so the player can exit the conversation.
 *   - Returns `[]` when there are no quests to act on — the dialogue stays a
 *     plain conversation with no synthetic choices.
 */
export function buildQuestDialogueOptions(
  npcId: string,
  inputs: QuestOptionInputs,
  t: Translate,
): DialogueOption[] {
  void npcId; // npcId is captured by the upstream filter; passed for symmetry.
  const opts: DialogueOption[] = [];
  const { offered, accepted, canActOnQuests } = inputs;

  // Acceptable quests — open the in-dialogue summary by emitting an
  // accept_quest option (the box renders DialogueQuestSummary for it later).
  for (const q of offered) {
    opts.push({
      id: `accept_quest_${q.id}`,
      label:
        offered.length === 1
          ? t("ui.dialogue.acceptQuest")
          : `${t("ui.dialogue.acceptQuest")} — ${q.title}`,
      enabled: canActOnQuests,
      action: { type: "accept_quest", questId: q.id },
    });
  }

  // Reporting / completing quests.
  for (const q of accepted) {
    const labelKey =
      q.presentationState === "ready_to_complete"
        ? "ui.dialogue.completeQuest"
        : "ui.dialogue.reportBack";
    opts.push({
      id: `complete_quest_${q.id}`,
      label:
        accepted.length === 1
          ? t(labelKey)
          : `${t(labelKey)} — ${q.title}`,
      enabled: canActOnQuests,
      action: { type: "complete_quest", questId: q.id },
    });
  }

  if (opts.length > 0) {
    opts.push({
      id: "leave",
      label: t("ui.dialogue.leave"),
      enabled: true,
      action: { type: "close" },
    });
  }

  return opts;
}
