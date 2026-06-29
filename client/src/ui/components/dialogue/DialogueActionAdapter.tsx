import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useHudLegacyActions } from "../../hooks/useHudLegacyActions";
import { useInteractionUiActions } from "../../state/InteractionUiProvider";
import { useControlledCharacterId } from "../../hooks/useControlledCharacter";
import { isRedesignedShopWindowEnabled } from "../../config/ui-features";
import { useToast } from "../primitives";
import type { DialogueAction } from "../../dialogue/dialogue-types";
import type { DialogueActionResult } from "../../dialogue/dialogue-actions";
import {
  questErrorI18nKey,
  questTrackingActions,
  useAcceptQuest,
  useCompleteQuest,
  useQuestsView,
} from "../../quests";
import type { QuestActionResult } from "../../../types/api";
import { DialogueBox } from "./DialogueBox";

// Unified dialogue action executor (Phase 4 → extended in 5 / 6). The ONLY
// place that turns a chosen DialogueAction into a side effect, via explicit
// callback bridges — never by reaching into AppContent internals or running
// strings.
//
//   continue / close      → handled locally by the box (here for completeness)
//   open_shop             → redesigned: enter the `shop` interaction mode (the
//                            ShopWindow owns the world-pause lease); legacy
//                            fallback: the old ShopPanel bridge. Either way
//                            the dialogue closes.
//   show_quest_offer      → read-only summary already rendered in the box
//   accept_quest          → REAL POST /api/quest/accept via React Query
//                            mutation. Optimistic-free. On success → toast +
//                            auto-track (under the 3-quest cap) + KEEP the
//                            session so the player can chat / accept another
//                            offer. On failure → friendly error toast keyed by
//                            the real server code; session stays open.
//   complete_quest        → REAL POST /api/quest/complete. On success → toast
//                            with the SERVER reward, untrack the completed
//                            quest, refresh inventory/quests via the mutation
//                            invalidations; session stays open. On failure →
//                            same error mapping.
//   attack / custom       → unsupported in normal dialogue (later phases).

export interface DialogueActionDeps {
  openShopRedesigned: (npcId: string) => void;
  openShopLegacy: (npcId: string) => void;
  useRedesignedShop: boolean;
  notifyUnsupported: () => void;
  acceptQuest: (questId: string) => Promise<QuestActionResult>;
  completeQuest: (questId: string) => Promise<QuestActionResult>;
  onAcceptSuccess: (questId: string, result: QuestActionResult) => void;
  onAcceptFailure: (questId: string, result: QuestActionResult) => void;
  onCompleteSuccess: (questId: string, result: QuestActionResult) => void;
  onCompleteFailure: (questId: string, result: QuestActionResult) => void;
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
      case "accept_quest": {
        const res = await deps.acceptQuest(action.questId);
        if (res.ok) {
          deps.onAcceptSuccess(action.questId, res);
          // Keep the session: server now has the quest in 'accepted'; the next
          // NPC turn (or the player's `leave` option) closes it naturally.
          return { ok: true };
        }
        deps.onAcceptFailure(action.questId, res);
        return { ok: false, errorKey: questErrorI18nKey(res.code) };
      }
      case "complete_quest": {
        const res = await deps.completeQuest(action.questId);
        if (res.ok) {
          deps.onCompleteSuccess(action.questId, res);
          return { ok: true };
        }
        deps.onCompleteFailure(action.questId, res);
        return { ok: false, errorKey: questErrorI18nKey(res.code) };
      }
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
  const controlledId = useControlledCharacterId();
  const [useRedesignedShop] = useState(() => isRedesignedShopWindowEnabled());

  const accept = useAcceptQuest(controlledId);
  const complete = useCompleteQuest(controlledId);
  const { snapshot } = useQuestsView(controlledId);
  // Title lookup goes through a ref so the executor callback identity stays
  // stable across snapshot updates (no churn in the dialogue box memoisation).
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const resolveQuestTitle = useCallback((id: string): string => {
    return snapshotRef.current.byId.get(id)?.title ?? "";
  }, []);

  const onAcceptSuccess = useCallback(
    (questId: string, _res: QuestActionResult) => {
      const title = resolveQuestTitle(questId);
      toast({
        variant: "success",
        title: t("ui.quest.newQuest"),
        description: title || undefined,
      });
      if (controlledId) {
        const r = questTrackingActions.autoTrack(controlledId, questId);
        if (r.reachedLimit) {
          toast({ variant: "info", title: t("ui.quest.trackingLimit") });
        }
      }
    },
    [resolveQuestTitle, toast, t, controlledId],
  );

  const onAcceptFailure = useCallback(
    (_questId: string, res: QuestActionResult) => {
      toast({ variant: "error", title: t(questErrorI18nKey(res.code)) });
    },
    [toast, t],
  );

  const onCompleteSuccess = useCallback(
    (questId: string, res: QuestActionResult) => {
      const title = resolveQuestTitle(questId);
      const reward =
        typeof res.rewardGold === "number" && res.rewardGold > 0
          ? t("ui.quest.rewardGold", { gold: res.rewardGold })
          : undefined;
      toast({
        variant: "success",
        title: t("ui.quest.questCompleted"),
        description: [title, reward].filter(Boolean).join(" · ") || undefined,
      });
      if (controlledId) {
        questTrackingActions.untrack(controlledId, questId);
      }
    },
    [resolveQuestTitle, toast, t, controlledId],
  );

  const onCompleteFailure = useCallback(
    (_questId: string, res: QuestActionResult) => {
      toast({ variant: "error", title: t(questErrorI18nKey(res.code)) });
    },
    [toast, t],
  );

  const onAction = useMemo(() => {
    const acceptQuest = (questId: string) => accept.mutateAsync({ questId });
    const completeQuest = (questId: string) => complete.mutateAsync({ questId });
    return buildDialogueActionExecutor({
      openShopRedesigned: (npcId) => interaction.openShop(npcId),
      openShopLegacy: (npcId) => legacy.openShop(npcId),
      useRedesignedShop,
      notifyUnsupported: () =>
        toast({ variant: "info", title: t("ui.dialogue.unavailable") }),
      acceptQuest,
      completeQuest,
      onAcceptSuccess,
      onAcceptFailure,
      onCompleteSuccess,
      onCompleteFailure,
    });
  }, [
    accept,
    complete,
    legacy,
    interaction,
    useRedesignedShop,
    toast,
    t,
    onAcceptSuccess,
    onAcceptFailure,
    onCompleteSuccess,
    onCompleteFailure,
  ]);

  return <DialogueBox onAction={onAction} />;
}
