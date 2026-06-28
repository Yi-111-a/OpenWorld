import { Fragment } from "react";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { isNineSliceAsset } from "../../theme/asset-utils";
import { NineSliceFrame } from "./NineSliceFrame";
import "./KeyboardHint.css";

export interface KeyboardHintProps {
  /** A single key ("F") or a combo (["Shift", "F"]). */
  keyLabel: string | string[];
  /** Optional i18n'd description rendered after the keycap(s). */
  label?: string;
  className?: string;
}

const KEYCAP = worldxWoodAssets.buttons.keycapEmpty;

/** Renders key glyphs as DOM text on the (glyph-less) keycap art. */
export function KeyboardHint({ keyLabel, label, className = "" }: KeyboardHintProps) {
  const keys = Array.isArray(keyLabel) ? keyLabel : [keyLabel];
  const capAsset = isNineSliceAsset(KEYCAP) ? KEYCAP : undefined;

  return (
    <span className={`wx-kbd ${className}`}>
      <span className="wx-kbd__keys">
        {keys.map((k, i) => (
          <Fragment key={`${k}-${i}`}>
            {i > 0 && <span className="wx-kbd__plus" aria-hidden="true">+</span>}
            <NineSliceFrame
              asset={capAsset}
              fallbackVariant="paper"
              className="wx-kbd__cap"
              contentPadding={0}
            >
              <kbd className="wx-kbd__key">{k}</kbd>
            </NineSliceFrame>
          </Fragment>
        ))}
      </span>
      {label && <span className="wx-kbd__label">{label}</span>}
    </span>
  );
}
