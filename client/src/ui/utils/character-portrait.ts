import type { CSSProperties } from "react";
import type { SpriteRegion } from "../components/primitives/PortraitFrame";

// Shared resolver for a character's portrait crop (Phase 4). Single source for
// the head-and-shoulders window inside the front-facing idle frame, reused by
// the controlled-character HUD (Phase 2) and the DialogueBox. Character sprite
// sheets are 1024²; frame 170×204; row 1 col 0 (y=204) is the front idle.

export function characterPortraitSprite(id: string): SpriteRegion {
  return {
    url: `/assets/characters/${id}/spritesheet.png`,
    regionX: 31,
    regionY: 228, // 204 (front frame) + 24 (head top)
    regionSize: 107,
    sheetWidth: 1024,
  };
}

/** CSS for painting a sprite-sheet region as a `innerPx`-square background. */
export function spriteRegionStyle(s: SpriteRegion, innerPx: number): CSSProperties {
  const scale = innerPx / s.regionSize;
  const sheetPx = s.sheetWidth * scale;
  return {
    backgroundImage: `url("${s.url}")`,
    backgroundRepeat: "no-repeat",
    backgroundSize: `${sheetPx}px ${sheetPx}px`,
    backgroundPosition: `${-s.regionX * scale}px ${-s.regionY * scale}px`,
    imageRendering: "pixelated",
  };
}
