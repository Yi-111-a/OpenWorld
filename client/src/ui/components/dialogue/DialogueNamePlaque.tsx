import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { NineSliceFrame } from "../primitives/NineSliceFrame";

const PLAQUE = worldxWoodAssets.dialogue.dialogueNamePlaque;

/** Wooden name plaque overlapping the dialogue frame. Long names truncate with
 * a title tooltip. */
export function DialogueNamePlaque({ name }: { name: string }) {
  return (
    <NineSliceFrame asset={PLAQUE} fallbackVariant="wood" contentPadding={0} className="wx-dlg-name" data-testid="dialogue-name">
      <span className="wx-dlg-name__text wx-truncate" title={name}>
        {name}
      </span>
    </NineSliceFrame>
  );
}
