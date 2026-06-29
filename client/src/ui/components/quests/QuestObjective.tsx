import { useTranslation } from "react-i18next";
import type { QuestViewModel } from "../../quests";

/**
 * Objective strip (code-drawn). Shows the type-tagged objective line
 * ("Fetch · 茶饼") and, when available, a `progressText`. The server has no
 * quantity field today so `progressText` is always null — the row simply
 * describes the goal with no fake counter.
 */
export function QuestObjective({ quest }: { quest: QuestViewModel }) {
  const { t } = useTranslation();
  return (
    <div className="wx-qj-objective" data-testid="quest-objective">
      <div className="wx-qj-objective__label">{t("ui.quest.objective")}</div>
      <div className="wx-qj-objective__text">{quest.objectiveText}</div>
      {quest.progressText ? (
        <div className="wx-qj-objective__progress">{quest.progressText}</div>
      ) : null}
    </div>
  );
}
