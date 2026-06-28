import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useHudLegacyActions } from "../../hooks/useHudLegacyActions";
import { useToast } from "../primitives";
import type { DialogueAction } from "../../dialogue/dialogue-types";
import type { DialogueActionResult } from "../../dialogue/dialogue-actions";
import { DialogueBox } from "./DialogueBox";

// Unified dialogue action executor (Phase 4). The ONLY place that turns a chosen
// DialogueAction into a side effect, via explicit callback bridges — never by
// reaching into AppContent internals or running arbitrary strings.
//   continue/close → handled locally by the box (here for completeness)
//   open_shop      → legacy ShopPanel bridge (Phase 5 replaces it); closes first
//   accept/complete quest, attack, custom → unsupported in Phase 4 (no fake
//                    success): a friendly toast, session stays open.
export function buildDialogueActionExecutor(
  legacy: { openShop: (npcId: string) => void },
  notifyUnsupported: () => void,
): (action: DialogueAction) => Promise<DialogueActionResult> {
  return async (action) => {
    switch (action.type) {
      case "continue":
        return { ok: true };
      case "close":
        return { ok: true, closeSession: true };
      case "open_shop":
        legacy.openShop(action.npcId);
        return { ok: true, closeSession: true };
      case "show_quest_offer":
        return { ok: true }; // read-only summary rendered in the box
      case "accept_quest":
      case "complete_quest":
      case "attack":
      case "custom":
      default:
        notifyUnsupported();
        return { ok: false, errorKey: "ui.dialogue.unavailable" };
    }
  };
}

/** Renders the DialogueBox wired to the real action executor. */
export function DialogueActionAdapter() {
  const { t } = useTranslation();
  const legacy = useHudLegacyActions();
  const { toast } = useToast();

  const onAction = useCallback(
    (action: DialogueAction) =>
      buildDialogueActionExecutor(legacy, () =>
        toast({ variant: "info", title: t("ui.dialogue.unavailable") }),
      )(action),
    [legacy, toast, t],
  );

  return <DialogueBox onAction={onAction} />;
}
