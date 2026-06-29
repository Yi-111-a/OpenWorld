import { memo, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { NineSliceFrame, UiIcon } from "../primitives";
import type { SemanticIconName } from "../../theme/icon-semantic-map";
import { useControlledCharacterId } from "../../hooks/useControlledCharacter";
import { useHudLegacyActions } from "../../hooks/useHudLegacyActions";
import { useInteractionUiActions } from "../../state/InteractionUiProvider";
import {
  MAX_TRACKED,
  useQuestsView,
  useTrackedQuestIds,
} from "../../quests";
import type { QuestViewModel } from "../../quests";
import { isRedesignedQuestJournalEnabled } from "../../config/ui-features";
import "./hud.css";

const FRAME = worldxWoodAssets.hud.questTrackerFrame;

const QUEST_ICON: Record<QuestViewModel["type"], SemanticIconName> = {
  fetch: "questCollect",
  deliver: "questDeliver",
  talk: "questTalk",
};

/** Left-side tracker showing up to 3 quests the player has explicitly tracked
 * (Phase 6). Falls back to nothing when no quests are tracked — players who
 * accept their first quest auto-track it via the dialogue mutation, so the
 * tracker appears the moment the first commission is taken. */
export const QuestTracker = memo(function QuestTracker() {
  const id = useControlledCharacterId();
  if (!id) return null;
  return <Inner id={id} />;
});

function Inner({ id }: { id: string }) {
  const { t } = useTranslation();
  const { snapshot } = useQuestsView(id);
  const trackedIds = useTrackedQuestIds(id);
  const legacy = useHudLegacyActions();
  const interaction = useInteractionUiActions();

  const tracked = useMemo<QuestViewModel[]>(() => {
    const out: QuestViewModel[] = [];
    for (const qid of trackedIds) {
      const vm = snapshot.byId.get(qid);
      if (vm && vm.serverStatus === "accepted") out.push(vm);
      if (out.length >= MAX_TRACKED) break;
    }
    return out;
  }, [trackedIds, snapshot]);

  if (tracked.length === 0) return null;

  const openJournal = () => {
    if (isRedesignedQuestJournalEnabled()) interaction.openQuestJournal();
    else legacy.openQuestPanel();
  };

  return (
    <NineSliceFrame asset={FRAME} className="wx-qt" minWidth={200}>
      <div className="wx-qt__title">
        <UiIcon name="quest" decorative size="sm" />
        <span>{t("ui.hud.questTracker")}</span>
      </div>
      <ul className="wx-qt__list">
        {tracked.map((q) => (
          <li key={q.id}>
            <button
              type="button"
              className="wx-qt__item"
              data-state={q.presentationState}
              data-testid={`quest-tracker-row-${q.id}`}
              onClick={openJournal}
            >
              <UiIcon name={QUEST_ICON[q.type]} decorative size="sm" />
              <span className="wx-qt__text">
                <span className="wx-qt__name wx-truncate">{q.title}</span>
                <span className="wx-qt__obj wx-truncate">{q.objectiveText}</span>
              </span>
              {q.presentationState === "ready_to_complete" ? (
                <UiIcon name="success" decorative size="sm" />
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </NineSliceFrame>
  );
}
