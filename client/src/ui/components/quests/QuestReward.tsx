import { useTranslation } from "react-i18next";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { NineSliceFrame, UiIcon } from "../primitives";

const FRAME = worldxWoodAssets.quests.questRewardFrame;

/**
 * Wood reward frame. Rendered ONLY when the server actually returned a
 * positive gold reward — otherwise the slot is omitted to keep the layout
 * honest (no empty placeholder).
 */
export function QuestReward({ rewardGold }: { rewardGold: number | null }) {
  const { t } = useTranslation();
  if (rewardGold == null || rewardGold <= 0) return null;
  return (
    <NineSliceFrame
      asset={FRAME}
      className="wx-qj-reward"
      contentPadding={12}
      data-testid="quest-reward"
    >
      <div className="wx-qj-reward__label">{t("ui.quest.reward")}</div>
      <div className="wx-qj-reward__row">
        <UiIcon name="coin" decorative size="sm" />
        <span>{rewardGold}</span>
      </div>
    </NineSliceFrame>
  );
}
