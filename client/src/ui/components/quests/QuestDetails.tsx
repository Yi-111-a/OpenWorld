import { useTranslation } from "react-i18next";
import { PixelButton, ScrollArea } from "../primitives";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import type { QuestViewModel } from "../../quests";
import { QuestStatusBadge } from "./QuestStatusBadge";
import { QuestObjective } from "./QuestObjective";
import { QuestReward } from "./QuestReward";

const TRACK_BTN = worldxWoodAssets.quests.questTrackButton;
void TRACK_BTN; // reserved for a future track-button skin

export interface QuestDetailsProps {
  quest: QuestViewModel | null;
  /** Resolved giver name (from the characters Query); undefined → fallback. */
  giverName: string | undefined;
  tracked: boolean;
  trackingDisabled: boolean;
  onToggleTrack: () => void;
  onBack?: () => void;
  showBack?: boolean;
}

export function QuestDetails({
  quest,
  giverName,
  tracked,
  trackingDisabled,
  onToggleTrack,
  onBack,
  showBack,
}: QuestDetailsProps) {
  const { t } = useTranslation();
  if (!quest) {
    return (
      <div className="wx-qj-details" data-testid="quest-details-empty">
        <p className="wx-qj-details__hint">{t("ui.quest.selectQuest")}</p>
      </div>
    );
  }
  return (
    <div
      className="wx-qj-details"
      data-state={quest.presentationState}
      data-testid="quest-details"
    >
      {showBack && onBack ? (
        <button
          type="button"
          className="wx-qj-details__back"
          onClick={onBack}
          data-testid="quest-details-back"
        >
          ← {t("ui.quest.backToList")}
        </button>
      ) : null}

      <header className="wx-qj-details__head">
        <div className="wx-qj-details__title-row">
          <h3 className="wx-qj-details__title">{quest.title}</h3>
          <QuestStatusBadge state={quest.presentationState} />
        </div>
        <div className="wx-qj-details__meta">
          <span className="wx-qj-details__meta-item">
            {t("ui.quest.giver")}:&nbsp;
            <strong>{giverName || quest.giverId || t("ui.quest.noGiver")}</strong>
          </span>
          <span className="wx-qj-details__meta-item">
            {t("ui.quest.type")}:&nbsp;
            <strong>{t(`ui.quest.type.${quest.type}`)}</strong>
          </span>
        </div>
      </header>

      <ScrollArea className="wx-qj-details__body">
        <p className="wx-qj-details__desc">{quest.description}</p>
        <QuestObjective quest={quest} />
        {quest.completionHint.state === "possibly_ready" ? (
          <p className="wx-qj-details__hint wx-qj-details__hint--ready" data-testid="quest-ready-hint">
            {t("ui.quest.possiblyReady")}
          </p>
        ) : null}
        <QuestReward rewardGold={quest.rewardGold} />
      </ScrollArea>

      {quest.presentationState !== "completed" ? (
        <footer className="wx-qj-details__footer">
          <PixelButton
            size="md"
            variant={tracked ? "ghost" : "secondary"}
            onClick={onToggleTrack}
            disabled={trackingDisabled}
            data-testid="quest-track-toggle"
            data-tracked={tracked || undefined}
          >
            {tracked ? t("ui.quest.untrack") : t("ui.quest.track")}
          </PixelButton>
        </footer>
      ) : null}
    </div>
  );
}
