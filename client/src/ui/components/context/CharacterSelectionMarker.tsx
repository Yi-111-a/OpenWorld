import { forwardRef } from "react";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";

// Subtle ring drawn around the selected (or controlled) character. Phaser only
// highlights the *controlled* character (setControlHighlight); plain single-click
// selection has no Phaser visual, so this React marker fills that gap. It never
// touches the Phaser selection visual and is purely decorative:
// pointer-events:none so it never intercepts map clicks, and it sits below the
// sprite via low opacity (does not occlude the character).
//
// Positioned by useCharacterAnchor via a transform on the forwarded ref; starts
// hidden until the RAF places it.

const RING = worldxWoodAssets.dialogue.characterSelectionRing;
const SIZE = 96; // on-screen ring diameter (px); art is downscaled

export interface CharacterSelectionMarkerProps {
  controlled?: boolean;
}

export const CharacterSelectionMarker = forwardRef<HTMLDivElement, CharacterSelectionMarkerProps>(
  function CharacterSelectionMarker({ controlled = false }, ref) {
    return (
      <div
        ref={ref}
        className="wx-selection-marker"
        data-controlled={controlled || undefined}
        aria-hidden="true"
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          width: SIZE,
          height: SIZE,
          visibility: "hidden",
          pointerEvents: "none",
          zIndex: 30,
          backgroundImage: `url("${RING.path}")`,
          backgroundSize: "contain",
          backgroundRepeat: "no-repeat",
          backgroundPosition: "center",
          opacity: controlled ? 0.9 : 0.6,
          filter: controlled ? "drop-shadow(0 0 4px rgba(116,185,255,0.7))" : "none",
        }}
      />
    );
  },
);
