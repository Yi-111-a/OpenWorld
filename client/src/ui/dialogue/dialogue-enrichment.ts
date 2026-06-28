// Pure helpers for enriching a LIVE player dialogue with options derived from
// real data (Phase 5: vendor; Phase 6 adds quests). The server dialogue path
// only ever produces a plain `player_active` conversation, so the client looks
// up whether the NPC is a vendor / has quests and injects options ONLY when the
// backing data exists — never fabricated.

import type { DialogueOption, DialogueSession } from "./dialogue-types";

export type Translate = (key: string) => string;

/** The non-controlled participant of a player dialogue (the NPC), or null. */
export function resolveDialogueNpcId(
  session: Pick<DialogueSession, "initiatorId" | "targetId">,
  controlledId: string | null,
): string | null {
  for (const id of [session.targetId, session.initiatorId]) {
    if (id && id !== controlledId) return id;
  }
  return null;
}

/** "View goods" + "leave" — emitted only when the NPC is a confirmed vendor. */
export function buildShopDialogueOptions(
  npcId: string,
  t: Translate,
  canShop: boolean,
): DialogueOption[] {
  return [
    {
      id: "open_shop",
      label: t("ui.dialogue.openShop"),
      enabled: canShop,
      action: { type: "open_shop", npcId },
    },
    { id: "leave", label: t("ui.dialogue.leave"), enabled: true, action: { type: "close" } },
  ];
}
