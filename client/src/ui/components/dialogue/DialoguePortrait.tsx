import { useState } from "react";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { NineSliceFrame } from "../primitives/NineSliceFrame";
import { UiIcon } from "../primitives";
import { useDialoguePortrait } from "../../hooks/useDialoguePortrait";
import { spriteRegionStyle } from "../../utils/character-portrait";

const FRAME = worldxWoodAssets.dialogue.dialoguePortraitFrame;

export interface DialoguePortraitProps {
  characterId: string | null;
  name: string;
  portraitUrl?: string | null;
  sizePx?: number;
  dim?: boolean;
}

/** Framed speaker portrait. Reuses the shared sprite crop (Phase 2) + a graceful
 * icon fallback when the sheet is missing, so layout never breaks. */
export function DialoguePortrait({
  characterId,
  name,
  portraitUrl,
  sizePx = 120,
  dim = false,
}: DialoguePortraitProps) {
  const { sprite, src } = useDialoguePortrait(characterId, portraitUrl);
  const [errored, setErrored] = useState(false);
  const inner = Math.round(sizePx * 0.7);

  return (
    <NineSliceFrame
      asset={FRAME}
      fallbackVariant="wood"
      contentPadding={0}
      className={`wx-dlg-portrait${dim ? " is-dim" : ""}`}
      style={{ width: sizePx, height: sizePx }}
      data-testid="dialogue-portrait"
    >
      <div className="wx-dlg-portrait__inner" style={{ width: inner, height: inner }}>
        {sprite && !errored ? (
          <>
            <span
              className="wx-dlg-portrait__sprite"
              style={spriteRegionStyle(sprite, inner)}
              role="img"
              aria-label={name}
            />
            <img
              src={sprite.url}
              alt=""
              aria-hidden="true"
              className="wx-dlg-portrait__probe"
              onError={() => setErrored(true)}
            />
          </>
        ) : src && !errored ? (
          <img className="wx-dlg-portrait__img" src={src} alt={name} onError={() => setErrored(true)} />
        ) : (
          <span className="wx-dlg-portrait__fallback" role="img" aria-label={name} data-testid="dialogue-portrait-fallback">
            <UiIcon name="character" decorative />
          </span>
        )}
      </div>
    </NineSliceFrame>
  );
}
