import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useDialogueSession } from "./DialogueSessionProvider";
import { useControlledCharacterId } from "../hooks/useControlledCharacter";
import { useVendor } from "../shop/shop-query-hooks";
import { resolveDialogueNpcId, buildShopDialogueOptions } from "./dialogue-enrichment";

// Lazily enriches the ONE active player dialogue with a "view goods" option
// when (and only when) the NPC is a confirmed vendor (Phase 5). The vendor read
// is keyed and cached, fired only while a player dialogue with that NPC is open
// — never on plain character selection. A 404 (non-vendor) or any network error
// leaves the conversation as ordinary dialogue (no option, no surfaced failure).
//
// Each session is enriched at most once; ambient / story dialogues are skipped.
export function DialogueEnrichment() {
  const { session, setOptions } = useDialogueSession();
  const controlledId = useControlledCharacterId();
  const { t } = useTranslation();

  const isPlayerDialogue = session?.kind === "player_active";
  const npcId = isPlayerDialogue && session ? resolveDialogueNpcId(session, controlledId) : null;

  const vendor = useVendor(npcId, controlledId);
  const enrichedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!session) {
      enrichedFor.current = null;
      return;
    }
    if (enrichedFor.current === session.id) return;
    if (!isPlayerDialogue || !npcId) return;
    // A confirmed vendor (query resolved). Selling is possible even with empty
    // stock, so any successful vendor payload qualifies for the shop option.
    if (vendor.isSuccess && vendor.data) {
      enrichedFor.current = session.id;
      setOptions(buildShopDialogueOptions(npcId, t, true));
    }
  }, [session, isPlayerDialogue, npcId, vendor.isSuccess, vendor.data, setOptions, t]);

  return null;
}
