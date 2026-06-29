import { useTranslation } from "react-i18next";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { NineSliceFrame } from "../primitives";
import type { QuestViewModel } from "../../quests";

const FRAME = worldxWoodAssets.quests.questObjectiveRow;

/**
 * Wood objective strip. Shows the type-tagged objective line ("Fetch · 茶饼")
 * and, when available, a `progressText`. The server has no quantity field
 * today so `progressText` is always null — the row simply describes the goal
 * with no fake counter.
 */
export function QuestObjective({ quest }: { quest: QuestViewModel }) {
  const { t } = useTranslation();
  return (
    <NineSliceFrame
      asset={FRAME}
      className="wx-qj-objective"
      contentPadding={10}
      data-testid="quest-objective"
    >
      <div className="wx-qj-objective__label">{t("ui.quest.objective")}</div>
      <div className="wx-qj-objective__text">{quest.objectiveText}</div>
      {quest.progressText ? (
        <div className="wx-qj-objective__progress">{quest.progressText}</div>
      ) : null}
    </NineSliceFrame>
  );
}
