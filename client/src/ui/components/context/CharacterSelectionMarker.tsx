import { forwardRef } from "react";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";

// Flat yellow ring on the GROUND at the selected character's feet — NOT a box
// or a circle around the body. Single-click selection has no Phaser visual, so
// this React marker fills that gap. Purely decorative: pointer-events:none so it
// never intercepts map clicks. Positioned by useCharacterAnchor (centred on the
// foot point) via a transform on the forwarded ref; starts hidden until placed.

const RING = worldxWoodAssets.dialogue.characterSelectionRing;
const W = 58; // ground-ring width (px)
const H = 22; // flattened height → ellipse on the ground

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
          width: W,
          height: H,
          visibility: "hidden",
          pointerEvents: "none",
          zIndex: 30,
          backgroundImage: `url("${RING.path}")`,
          backgroundSize: "100% 100%", // stretch the circular ring → flat ground ellipse
          backgroundRepeat: "no-repeat",
          backgroundPosition: "center",
          opacity: controlled ? 0.95 : 0.85,
          filter: controlled ? "drop-shadow(0 0 3px rgba(116,185,255,0.7))" : "none",
        }}
      />
    );
  },
);
