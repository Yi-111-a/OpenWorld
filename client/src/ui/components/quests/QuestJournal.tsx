import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { NineSliceFrame, PixelButton, useToast } from "../primitives";
import { useControlledCharacterId } from "../../hooks/useControlledCharacter";
import { useCharactersList } from "../../queries/character-queries";
import { useEventBus } from "../../hooks/useEventBus";
import { useInteractionUiActions } from "../../state/InteractionUiProvider";
import { useInteractionPause } from "../../state/InteractionPauseProvider";
import {
  MAX_TRACKED,
  categorizeForJournal,
  questTrackingActions,
  sortViewModelsForJournal,
  useQuestTrackingState,
  useQuestsView,
} from "../../quests";
import { QuestJournalTabs, type QuestJournalTab } from "./QuestJournalTabs";
import { QuestJournalList } from "./QuestJournalList";
import { QuestDetails } from "./QuestDetails";
import "./QuestJournal.css";

const FRAME = worldxWoodAssets.quests.questJournalFrame;

/** True on narrow viewports (≤768px) → collapse to list/details two-page. */
function useIsNarrow(): boolean {
  const [narrow, setNarrow] = useState(
    () =>
      typeof window !== "undefined" &&
      !!window.matchMedia &&
      window.matchMedia("(max-width: 768px)").matches,
  );
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(max-width: 768px)");
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return narrow;
}

export function QuestJournal() {
  const { t } = useTranslation();
  const controlledId = useControlledCharacterId();
  const { closeQuestJournal } = useInteractionUiActions();
  const pause = useInteractionPause();
  const bus = useEventBus();
  const narrow = useIsNarrow();
  const { toast } = useToast();

  // Own the pause lease for the journal's lifetime.
  useEffect(() => {
    pause.acquire("quest_journal");
    return () => pause.release("quest_journal");
  }, [pause]);

  // Close on a control switch or a map change (parity with ShopWindow §13).
  const ownerAtOpen = useRef(controlledId);
  useEffect(() => {
    if (controlledId !== ownerAtOpen.current || !controlledId) closeQuestJournal();
  }, [controlledId, closeQuestJournal]);
  useEffect(() => {
    const onMap = () => closeQuestJournal();
    bus.on("map_changed", onMap);
    return () => {
      bus.off("map_changed", onMap);
    };
  }, [bus, closeQuestJournal]);

  const { snapshot, isLoading, isError } = useQuestsView(controlledId);
  const trackingState = useQuestTrackingState();
  const trackedIds = useMemo(
    () => new Set(controlledId ? trackingState[controlledId] ?? [] : []),
    [trackingState, controlledId],
  );

  // Self-prune the tracking store every time the snapshot updates so the HUD
  // never shows ghost ids (completed / failed / non-existent quests). prune()
  // is idempotent — it returns the same state ref when nothing changes, so
  // this does not cause render churn.
  useEffect(() => {
    if (!controlledId) return;
    if (snapshot.quests.length === 0) return;
    const quests = snapshot.quests.map((q) => ({
      id: q.id,
      giverId: q.giverId,
      type: q.type,
      itemName: q.itemName ?? undefined,
      targetId: q.targetId ?? undefined,
      title: q.title,
      description: q.description,
      rewardGold: q.rewardGold ?? 0,
      status: q.serverStatus,
    }));
    questTrackingActions.prune(controlledId, quests);
  }, [snapshot.quests, controlledId]);

  // ── Categories + sorted lists ────────────────────────────────────────────
  const categories = useMemo(() => categorizeForJournal(snapshot), [snapshot]);
  const sortedByTab = useMemo(() => ({
    in_progress: sortViewModelsForJournal(categories.inProgress),
    ready_to_complete: sortViewModelsForJournal(categories.readyToComplete),
    completed: sortViewModelsForJournal(categories.completed),
  }), [categories]);
  const counts: Record<QuestJournalTab, number> = {
    in_progress: categories.inProgress.length,
    ready_to_complete: categories.readyToComplete.length,
    completed: categories.completed.length,
  };

  // Default to "ready_to_complete" when there's at least one (so the player
  // sees "go report back" immediately on opening), else "in_progress".
  const [tab, setTab] = useState<QuestJournalTab>(() =>
    counts.ready_to_complete > 0 ? "ready_to_complete" : "in_progress",
  );
  // If the chosen tab becomes empty after a refresh, fall back automatically.
  useEffect(() => {
    if (counts[tab] === 0) {
      const fallback: QuestJournalTab =
        counts.in_progress > 0
          ? "in_progress"
          : counts.ready_to_complete > 0
            ? "ready_to_complete"
            : "completed";
      if (fallback !== tab) setTab(fallback);
    }
  }, [tab, counts.in_progress, counts.ready_to_complete, counts.completed]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Auto-select first quest in the active tab when nothing's selected, but
  // only on desktop — on narrow we wait for the user to tap a row.
  useEffect(() => {
    if (narrow) return;
    if (selectedId && snapshot.byId.has(selectedId)) return;
    const first = sortedByTab[tab][0]?.id ?? null;
    setSelectedId(first);
  }, [tab, sortedByTab, snapshot, selectedId, narrow]);

  const selected = selectedId ? snapshot.byId.get(selectedId) ?? null : null;
  // Pull the resolved name from the characters Query (the same source the
  // adapter uses, so no extra request).
  const charsList = useCharactersList();
  const resolvedGiverName = useMemo(() => {
    if (!selected) return undefined;
    const c = (charsList.data ?? []).find((x) => x.id === selected.giverId);
    return c?.name ?? undefined;
  }, [selected, charsList.data]);

  const handleSelect = useCallback((id: string) => setSelectedId(id), []);
  const handleToggleTrack = useCallback(() => {
    if (!controlledId || !selected) return;
    const r = questTrackingActions.toggle(controlledId, selected.id);
    if (r.reachedLimit) {
      toast({ variant: "info", title: t("ui.quest.trackingLimit") });
    }
  }, [controlledId, selected, t, toast]);

  if (!controlledId) {
    return (
      <div className="wx-qj-root" data-testid="quest-journal-no-control">
        <div className="wx-qj-backdrop" aria-hidden="true" />
        <div className="wx-qj-window wx-qj-window--empty" role="dialog">
          <p className="wx-qj-empty-hint">{t("ui.quest.needController")}</p>
          <PixelButton size="md" onClick={() => closeQuestJournal()}>
            {t("ui.dialogue.close")}
          </PixelButton>
        </div>
      </div>
    );
  }

  const trackedCount = trackedIds.size;
  // Tracking only meaningful for non-completed quests; cap message uses MAX_TRACKED.
  const trackDisabled =
    !selected ||
    selected.presentationState === "completed" ||
    (!trackedIds.has(selected.id) && trackedCount >= MAX_TRACKED);

  // Narrow uses a 2-page view: tabs+list → details. On desktop both are
  // visible simultaneously.
  const showDetails = !narrow || selectedId != null;
  const showList = !narrow || selectedId == null;

  return (
    <div
      className="wx-qj-root"
      data-testid="quest-journal"
      data-narrow={narrow || undefined}
    >
      <div className="wx-qj-backdrop" aria-hidden="true" />
      <NineSliceFrame
        asset={FRAME}
        className="wx-qj-window"
        contentPadding={20}
        role="dialog"
        aria-label={t("ui.quest.journal")}
      >
        <header className="wx-qj-header">
          <h2 className="wx-qj-title wx-title-font">{t("ui.quest.journal")}</h2>
          <button
            type="button"
            className="wx-qj-close"
            aria-label={t("ui.dialogue.close")}
            data-testid="quest-journal-close"
            onClick={() => closeQuestJournal()}
          >
            ×
          </button>
        </header>

        {showList ? (
          <div className="wx-qj-left">
            <QuestJournalTabs active={tab} onChange={setTab} counts={counts} />
            {isError ? (
              <div className="wx-qj-error" data-testid="quest-journal-error">
                {t("ui.quest.errors.generic")}
              </div>
            ) : isLoading ? (
              <div className="wx-qj-loading" data-testid="quest-journal-loading">
                …
              </div>
            ) : (
              <QuestJournalList
                quests={sortedByTab[tab]}
                selectedId={selectedId}
                trackedIds={trackedIds}
                emptyMessage={
                  tab === "in_progress"
                    ? t("ui.quest.noActive")
                    : tab === "ready_to_complete"
                      ? t("ui.quest.noReady")
                      : t("ui.quest.noCompleted")
                }
                onSelect={handleSelect}
              />
            )}
          </div>
        ) : null}

        {showDetails ? (
          <div className="wx-qj-right">
            <QuestDetails
              quest={selected}
              giverName={resolvedGiverName}
              tracked={!!selected && trackedIds.has(selected.id)}
              trackingDisabled={trackDisabled}
              onToggleTrack={handleToggleTrack}
              onBack={narrow ? () => setSelectedId(null) : undefined}
              showBack={narrow}
            />
          </div>
        ) : null}

        <footer className="wx-qj-footer">
          <PixelButton
            size="md"
            variant="ghost"
            onClick={() => closeQuestJournal()}
            data-testid="quest-journal-close-btn"
          >
            {t("ui.dialogue.close")}
          </PixelButton>
        </footer>
      </NineSliceFrame>
    </div>
  );
}
