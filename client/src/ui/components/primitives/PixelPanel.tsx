import type { CSSProperties, ReactNode } from "react";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { isNineSliceAsset } from "../../theme/asset-utils";
import type { UiAssetDescriptor } from "../../theme/worldx-wood-types";
import { NineSliceFrame } from "./NineSliceFrame";
import "./PixelPanel.css";

export type PixelPanelVariant = "paper" | "wood" | "darkPaper" | "transparent";
export type PixelPanelSize = "sm" | "md" | "lg";

export interface PixelPanelProps {
  variant?: PixelPanelVariant;
  size?: PixelPanelSize;
  framed?: boolean;
  interactive?: boolean;
  /** Override the default frame art. Only a 9-sliceable asset will stretch. */
  asset?: UiAssetDescriptor;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  onClick?: () => void;
}

const VARIANT_ASSET: Record<PixelPanelVariant, UiAssetDescriptor | null> = {
  paper: worldxWoodAssets.panels.panelMediumHorizontal,
  wood: worldxWoodAssets.panels.titlePlaqueLong,
  darkPaper: null, // no dark-parchment frame in the set → CSS fallback
  transparent: null,
};

const FALLBACK: Record<PixelPanelVariant, "paper" | "wood" | "dark"> = {
  paper: "paper",
  wood: "wood",
  darkPaper: "dark",
  transparent: "paper",
};

export function PixelPanel({
  variant = "paper",
  size = "md",
  framed = true,
  interactive = false,
  asset,
  className = "",
  style,
  children,
  onClick,
}: PixelPanelProps) {
  const cls =
    `wx-panel wx-panel--${size}` +
    (interactive ? " wx-panel--interactive" : "") +
    (className ? ` ${className}` : "");

  if (!framed || variant === "transparent") {
    return (
      <div
        className={`${cls} wx-panel--bare`}
        style={style}
        onClick={onClick}
        role={interactive ? "button" : undefined}
        tabIndex={interactive ? 0 : undefined}
      >
        {children}
      </div>
    );
  }

  const chosen = asset ?? VARIANT_ASSET[variant];
  // Only feed a stretchable asset to NineSliceFrame; otherwise let it fall back.
  const frameAsset = isNineSliceAsset(chosen) ? chosen : undefined;

  return (
    <NineSliceFrame
      asset={frameAsset}
      fallbackVariant={FALLBACK[variant]}
      className={cls}
      style={style}
      onClick={onClick}
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
    >
      {children}
    </NineSliceFrame>
  );
}
