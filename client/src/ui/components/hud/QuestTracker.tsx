import { memo } from "react";
import { useTranslation } from "react-i18next";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { NineSliceFrame, UiIcon } from "../primitives";
import type { SemanticIconName } from "../../theme/icon-semantic-map";
import { useControlledCharacterId } from "../../hooks/useControlledCharacter";
import { useHudLegacyActions } from "../../hooks/useHudLegacyActions";
import { useQuests } from "../../queries/quest-queries";
import type { QuestInfo } from "../../../types/api";
import "./hud.css";

const FRAME = worldxWoodAssets.hud.questTrackerFrame;
const MAX_TRACKED = 3;

const QUEST_ICON: Record<QuestInfo["type"], SemanticIconName> = {
  fetch: "questCollect",
  deliver: "questDeliver",
  talk: "questTalk",
};

/** Left-side tracker showing up to 3 ACCEPTED quests. Hidden when none. */
export const QuestTracker = memo(function QuestTracker() {
  const id = useControlledCharacterId();
  if (!id) return null;
  return <Inner id={id} />;
});

function Inner({ id }: { id: string }) {
  const { t } = useTranslation();
  const { data } = useQuests(id);
  const legacy = useHudLegacyActions();

  const accepted = (data?.quests ?? [])
    .filter((q) => q.status === "accepted")
    .slice(0, MAX_TRACKED);

  if (accepted.length === 0) return null;

  const objective = (q: QuestInfo): string => {
    const type = t(`ui.quest.type.${q.type}`);
    if (q.itemName) return `${type} · ${q.itemName}`;
    return type;
  };

  return (
    <NineSliceFrame asset={FRAME} className="wx-qt" minWidth={200}>
      <div className="wx-qt__title">
        <UiIcon name="quest" decorative size="sm" />
        <span>{t("ui.hud.questTracker")}</span>
      </div>
      <ul className="wx-qt__list">
        {accepted.map((q) => (
          <li key={q.id}>
            <button
              type="button"
              className="wx-qt__item"
              onClick={() => legacy.openQuestPanel()}
            >
              <UiIcon name={QUEST_ICON[q.type]} decorative size="sm" />
              <span className="wx-qt__text">
                <span className="wx-qt__name wx-truncate">{q.title}</span>
                <span className="wx-qt__obj wx-truncate">{objective(q)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </NineSliceFrame>
  );
}
