import { useTranslation } from "react-i18next";
import { UiIcon } from "../primitives";
import type { QuestPresentationState } from "../../quests";

const ICON: Record<QuestPresentationState, "quest" | "questComplete" | "questCollect" | "questDeliver"> = {
  offered: "questCollect",
  in_progress: "quest",
  ready_to_complete: "quest",
  completed: "questComplete",
};

const LABEL_KEY: Record<QuestPresentationState, string> = {
  offered: "ui.quest.available",
  in_progress: "ui.quest.inProgress",
  ready_to_complete: "ui.quest.readyToComplete",
  completed: "ui.quest.completed",
};

export function QuestStatusBadge({
  state,
}: {
  state: QuestPresentationState;
}) {
  const { t } = useTranslation();
  return (
    <span
      className={`wx-qj-badge wx-qj-badge--${state}`}
      data-state={state}
      data-testid="quest-status-badge"
    >
      <UiIcon name={ICON[state]} decorative size="sm" />
      <span>{t(LABEL_KEY[state])}</span>
    </span>
  );
}
