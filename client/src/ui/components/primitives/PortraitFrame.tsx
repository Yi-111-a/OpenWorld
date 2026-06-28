import { useState, type CSSProperties, type ReactNode } from "react";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import "./PortraitFrame.css";

const RING_SRC = worldxWoodAssets.hud.portraitFrameRound.path;

/** A square sub-region of a sprite sheet, shown as a portrait. */
export interface SpriteRegion {
  url: string;
  regionX: number;
  regionY: number;
  regionSize: number;
  sheetWidth: number;
}

export interface PortraitFrameProps {
  src?: string | null;
  /** Render a region of a sprite sheet (e.g. the character's front frame). */
  sprite?: SpriteRegion | null;
  alt?: string;
  size?: "small" | "medium" | "large" | number;
  /** Shown when there is no avatar (e.g. a character icon). */
  fallback?: ReactNode;
  className?: string;
}

const SIZE_PX: Record<"small" | "medium" | "large", number> = {
  small: 44,
  medium: 64,
  large: 96,
};

function spriteStyle(s: SpriteRegion, innerPx: number): CSSProperties {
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

/** Circular wood portrait frame. Shows a sprite-sheet region, an avatar, or a
 *  fallback. The wood ring is overlaid on top; failures fall back gracefully. */
export function PortraitFrame({
  src,
  sprite,
  alt = "",
  size = "medium",
  fallback,
  className = "",
}: PortraitFrameProps) {
  const [errored, setErrored] = useState(false);
  const px = typeof size === "number" ? size : SIZE_PX[size];
  const innerPx = Math.round(px * 0.76);
  const showSprite = Boolean(sprite) && !errored;
  const showImage = !showSprite && Boolean(src) && !errored;

  return (
    <span
      className={`wx-portrait ${className}`}
      style={
        {
          width: px,
          height: px,
          "--wx-portrait-ring": `url("${RING_SRC}")`,
        } as CSSProperties
      }
    >
      <span className="wx-portrait__inner">
        {showSprite ? (
          <>
            <span
              className="wx-portrait__sprite"
              style={spriteStyle(sprite as SpriteRegion, innerPx)}
              role={alt ? "img" : undefined}
              aria-label={alt || undefined}
            />
            {/* Probe to detect a missing sheet → fall back to the icon. */}
            <img
              src={(sprite as SpriteRegion).url}
              alt=""
              aria-hidden="true"
              className="wx-portrait__probe"
              onError={() => setErrored(true)}
            />
          </>
        ) : showImage ? (
          <img
            className="wx-portrait__img"
            src={src as string}
            alt={alt}
            onError={() => setErrored(true)}
          />
        ) : (
          <span className="wx-portrait__fallback" aria-hidden={!alt}>
            {fallback}
          </span>
        )}
      </span>
      <span className="wx-portrait__ring" aria-hidden="true" />
    </span>
  );
}
