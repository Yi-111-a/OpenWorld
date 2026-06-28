import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useHudLegacyActions } from "../../hooks/useHudLegacyActions";
import { useInteractionUiActions } from "../../state/InteractionUiProvider";
import { isRedesignedShopWindowEnabled } from "../../config/ui-features";
import { useToast } from "../primitives";
import type { DialogueAction } from "../../dialogue/dialogue-types";
import type { DialogueActionResult } from "../../dialogue/dialogue-actions";
import { DialogueBox } from "./DialogueBox";

// Unified dialogue action executor (Phase 4, extended Phase 5). The ONLY place
// that turns a chosen DialogueAction into a side effect, via explicit callback
// bridges — never by reaching into AppContent internals or running strings.
//   continue/close → handled locally by the box (here for completeness)
//   open_shop      → redesigned: enter the `shop` interaction mode (the
//                    ShopWindow owns the world-pause lease); legacy fallback:
//                    the old ShopPanel bridge. Either way the dialogue closes.
//   accept/complete quest, attack, custom → unsupported here (Phase 6 wires
//                    quests): a friendly toast, session stays open. No fake ok.
export interface DialogueActionDeps {
  openShopRedesigned: (npcId: string) => void;
  openShopLegacy: (npcId: string) => void;
  useRedesignedShop: boolean;
  notifyUnsupported: () => void;
}

export function buildDialogueActionExecutor(
  deps: DialogueActionDeps,
): (action: DialogueAction) => Promise<DialogueActionResult> {
  return async (action) => {
    switch (action.type) {
      case "continue":
        return { ok: true };
      case "close":
        return { ok: true, closeSession: true };
      case "open_shop":
        if (deps.useRedesignedShop) deps.openShopRedesigned(action.npcId);
        else deps.openShopLegacy(action.npcId);
        return { ok: true, closeSession: true };
      case "show_quest_offer":
        return { ok: true }; // read-only summary rendered in the box
      case "accept_quest":
      case "complete_quest":
      case "attack":
      case "custom":
      default:
        deps.notifyUnsupported();
        return { ok: false, errorKey: "ui.dialogue.unavailable" };
    }
  };
}

/** Renders the DialogueBox wired to the real action executor. */
export function DialogueActionAdapter() {
  const { t } = useTranslation();
  const legacy = useHudLegacyActions();
  const interaction = useInteractionUiActions();
  const { toast } = useToast();
  const [useRedesignedShop] = useState(() => isRedesignedShopWindowEnabled());

  const onAction = useCallback(
    (action: DialogueAction) =>
      buildDialogueActionExecutor({
        openShopRedesigned: (npcId) => interaction.openShop(npcId),
        openShopLegacy: (npcId) => legacy.openShop(npcId),
        useRedesignedShop,
        notifyUnsupported: () =>
          toast({ variant: "info", title: t("ui.dialogue.unavailable") }),
      })(action),
    [legacy, interaction, useRedesignedShop, toast, t],
  );

  return <DialogueBox onAction={onAction} />;
}
