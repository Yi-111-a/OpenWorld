import { useTranslation } from "react-i18next";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { NineSliceFrame } from "../primitives/NineSliceFrame";
import { PixelButton } from "../primitives/PixelButton";

const FRAME = worldxWoodAssets.dialogue.questOfferFrame;

export interface DialogueQuestSummaryProps {
  title: string;
  description: string;
  objective?: string | null;
  /** Reward gold from real quest data — never parsed from description text. */
  rewardGold?: number | null;
  /** When provided, an Accept button is shown. Omit → read-only summary
   * (Phase 4 default; full accept lands in Phase 6). */
  onAccept?: () => void;
  acceptDisabled?: boolean;
  acceptPending?: boolean;
}

/** Read-only quest summary embedded in a dialogue. Renders ONLY real quest
 * metadata; it never computes or changes quest state. */
export function DialogueQuestSummary({
  title,
  description,
  objective,
  rewardGold,
  onAccept,
  acceptDisabled,
  acceptPending,
}: DialogueQuestSummaryProps) {
  const { t } = useTranslation();
  return (
    <NineSliceFrame asset={FRAME} fallbackVariant="paper" className="wx-dlg-quest" contentPadding={12} data-testid="dialogue-quest-summary">
      <div className="wx-dlg-quest__title">{title}</div>
      <p className="wx-dlg-quest__desc">{description}</p>
      {objective ? (
        <div className="wx-dlg-quest__row" data-testid="quest-objective">
          {objective}
        </div>
      ) : null}
      {typeof rewardGold === "number" ? (
        <div className="wx-dlg-quest__row" data-testid="quest-reward">
          🪙 {rewardGold}
        </div>
      ) : null}
      {onAccept ? (
        <PixelButton
          size="sm"
          variant="primary"
          disabled={acceptDisabled}
          loading={acceptPending}
          data-testid="quest-accept"
          onClick={onAccept}
        >
          {t("ui.dialogue.acceptQuest")}
        </PixelButton>
      ) : null}
    </NineSliceFrame>
  );
}
