import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { NineSliceFrame, UiIcon } from "../primitives";
import type { SemanticIconName } from "../../theme/icon-semantic-map";
import type { QuestViewModel } from "../../quests";

// Wood row assets per state. The "completed" art has its own muted colour and
// is used regardless of focus to clearly read as "done".
const ROW = worldxWoodAssets.quests;
const ROW_BY_PRES = {
  normal: ROW.questRowNormal,
  selected: ROW.questRowSelected,
  completed: ROW.questRowCompleted,
};

const TYPE_ICON: Record<QuestViewModel["type"], SemanticIconName> = {
  fetch: "questCollect",
  deliver: "questDeliver",
  talk: "questTalk",
};

export interface QuestListItemProps {
  quest: QuestViewModel;
  selected: boolean;
  tracked: boolean;
  onClick: () => void;
}

export function QuestListItem({ quest, selected, tracked, onClick }: QuestListItemProps) {
  const asset =
    quest.presentationState === "completed"
      ? ROW_BY_PRES.completed
      : selected
        ? ROW_BY_PRES.selected
        : ROW_BY_PRES.normal;
  return (
    <li
      className="wx-qj-row"
      data-state={quest.presentationState}
      data-selected={selected || undefined}
      data-tracked={tracked || undefined}
      data-testid={`quest-row-${quest.id}`}
    >
      <button type="button" className="wx-qj-row__btn" onClick={onClick}>
        <NineSliceFrame
          asset={asset}
          className="wx-qj-row__frame"
          contentPadding={10}
        >
          <div className="wx-qj-row__main">
            <UiIcon name={TYPE_ICON[quest.type]} decorative size="sm" />
            <div className="wx-qj-row__text">
              <div className="wx-qj-row__title wx-truncate">{quest.title}</div>
              <div className="wx-qj-row__obj wx-truncate">{quest.objectiveText}</div>
            </div>
            {tracked ? (
              <UiIcon name="trackPin" decorative size="sm" />
            ) : null}
          </div>
        </NineSliceFrame>
      </button>
    </li>
  );
}
