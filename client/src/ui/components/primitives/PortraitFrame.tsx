import { useState, type CSSProperties, type ReactNode } from "react";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import "./PortraitFrame.css";

const RING_SRC = worldxWoodAssets.hud.portraitFrameRound.path;

export interface PortraitFrameProps {
  src?: string | null;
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

/** Circular wood portrait frame. Avatar uses object-fit; never pixelated. */
export function PortraitFrame({
  src,
  alt = "",
  size = "medium",
  fallback,
  className = "",
}: PortraitFrameProps) {
  const [errored, setErrored] = useState(false);
  const px = typeof size === "number" ? size : SIZE_PX[size];
  const showImage = Boolean(src) && !errored;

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
        {showImage ? (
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
