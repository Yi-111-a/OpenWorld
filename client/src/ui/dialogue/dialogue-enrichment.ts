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

/**
 * Merge shop + quest options into the final enrichment list (Phase 6).
 *
 * Rules:
 *   - Shop options come first (the player almost always opens dialogue with a
 *     merchant to trade), then quest options, then `leave` (deduped).
 *   - When only one source produces options, the other is dropped (no padding).
 *   - When neither source produces options, returns [] so the box renders
 *     plain advance/close UI.
 */
export function mergeEnrichedOptions(
  shop: ReadonlyArray<DialogueOption>,
  quest: ReadonlyArray<DialogueOption>,
  t: Translate,
): DialogueOption[] {
  const merged: DialogueOption[] = [];
  // Strip any trailing `leave` from each source so the merged list ends in one.
  const stripLeave = (xs: ReadonlyArray<DialogueOption>) =>
    xs.filter((o) => o.id !== "leave");

  const shopCore = stripLeave(shop);
  const questCore = stripLeave(quest);
  merged.push(...shopCore, ...questCore);
  if (merged.length === 0) return [];
  merged.push({
    id: "leave",
    label: t("ui.dialogue.leave"),
    enabled: true,
    action: { type: "close" },
  });
  return merged;
}

/** Stable signature for a quest slice so the enrichment hook can decide
 * whether to re-emit options after the underlying data changes within the
 * same session (e.g. one of several offered quests was just accepted). */
export function questSliceSignature(
  offeredIds: ReadonlyArray<string>,
  acceptedIds: ReadonlyArray<string>,
): string {
  return `o:${[...offeredIds].sort().join(",")}|a:${[...acceptedIds].sort().join(",")}`;
}
