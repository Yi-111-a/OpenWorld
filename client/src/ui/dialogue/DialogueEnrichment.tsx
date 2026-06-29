import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useDialogueSession } from "./DialogueSessionProvider";
import { useControlledCharacterId } from "../hooks/useControlledCharacter";
import { useVendor } from "../shop/shop-query-hooks";
import {
  buildShopDialogueOptions,
  mergeEnrichedOptions,
  questSliceSignature,
  resolveDialogueNpcId,
} from "./dialogue-enrichment";
import {
  buildQuestDialogueOptions,
  getAcceptedByGiver,
  getOfferedByGiver,
  useQuestsView,
} from "../quests";

// Lazily enriches the ONE active player dialogue with options driven by REAL
// backing data (Phase 5: vendor; Phase 6: vendor + quests). Two independent
// queries fire while a player dialogue with a specific NPC is open:
//
//   • useVendor(npcId, controlledId) — emits a shop option iff the server
//     confirms vendor stock (a 404 leaves the conversation as ordinary chat).
//   • useQuestsView(controlledId)    — emits accept / report-back / complete
//     options for every quest where this NPC is the giver.
//
// Options are re-emitted whenever the underlying slice changes within the same
// session (so accepting one of several offered quests refreshes the choices —
// the accepted quest drops out of the "ask about commission" list and a
// "report back" option appears instead). The dedupe ref keys on (session.id,
// vendorReady, questSignature) so a single quests-cache update doesn't
// re-spam the reducer.
export function DialogueEnrichment() {
  const { session, setOptions } = useDialogueSession();
  const controlledId = useControlledCharacterId();
  const { t } = useTranslation();

  const isPlayerDialogue = session?.kind === "player_active";
  const npcId = isPlayerDialogue && session ? resolveDialogueNpcId(session, controlledId) : null;

  const vendor = useVendor(npcId, controlledId);
  const { snapshot } = useQuestsView(controlledId);

  // Quest slice relevant to THIS NPC.
  const { offered, accepted, signature } = useMemo(() => {
    if (!npcId) {
      return { offered: [], accepted: [], signature: "o:|a:" };
    }
    const off = getOfferedByGiver(snapshot, npcId);
    const acc = getAcceptedByGiver(snapshot, npcId);
    return {
      offered: off,
      accepted: acc,
      signature: questSliceSignature(off.map((q) => q.id), acc.map((q) => q.id)),
    };
  }, [npcId, snapshot]);

  // Re-emit when the (session, vendor-ready, quest-slice) tuple changes.
  // Vendor "ready" = success OR error (terminal); on error we just don't add
  // shop options. We wait for vendor terminal state so an early-quests-only
  // emission isn't overwritten 200ms later when the vendor query resolves.
  const vendorReady = vendor.isSuccess || vendor.isError;
  const enrichedKey = useRef<string | null>(null);

  useEffect(() => {
    if (!session) {
      enrichedKey.current = null;
      return;
    }
    if (!isPlayerDialogue || !npcId) return;
    if (!vendorReady) return;
    const key = `${session.id}|v:${vendor.isSuccess ? "1" : "0"}|${signature}`;
    if (enrichedKey.current === key) return;
    enrichedKey.current = key;

    const shop =
      vendor.isSuccess && vendor.data
        ? buildShopDialogueOptions(npcId, t, true)
        : [];
    const quest = buildQuestDialogueOptions(
      npcId,
      { offered, accepted, canActOnQuests: !!controlledId },
      t,
    );
    setOptions(mergeEnrichedOptions(shop, quest, t));
  }, [
    session,
    isPlayerDialogue,
    npcId,
    vendorReady,
    vendor.isSuccess,
    vendor.data,
    signature,
    offered,
    accepted,
    controlledId,
    setOptions,
    t,
  ]);

  return null;
}
