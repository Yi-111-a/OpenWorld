import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import type { UiAssetDescriptor } from "../../theme/worldx-wood-types";
import { isNineSliceAsset, warnMissingAssetOnce } from "../../theme/asset-utils";
import "./NineSliceFrame.css";

type DivProps = React.HTMLAttributes<HTMLDivElement>;

export interface NineSliceFrameProps extends DivProps {
  /** The frame art. Must be a 9-sliceable descriptor to actually stretch. */
  asset?: UiAssetDescriptor | null;
  minWidth?: number | string;
  minHeight?: number | string;
  /** CSS-only look used when no/forbidden/broken asset. */
  fallbackVariant?: "paper" | "wood" | "dark";
  /** Inner content padding; defaults to a comfortable token. */
  contentPadding?: number | string;
  children?: ReactNode;
}

interface NsVars extends CSSProperties {
  "--wx-ns-src"?: string;
  "--wx-ns-slice"?: string;
  "--wx-ns-bw"?: string;
}

/**
 * Renders a stretchable wood frame via CSS `border-image`. Slice insets come
 * straight from the manifest (the component never guesses). Corners never
 * stretch; the centre hosts `children`. Falls back to a readable CSS panel for
 * fixed-size / missing / failed-to-load assets so content is never lost.
 */
export function NineSliceFrame({
  asset,
  minWidth,
  minHeight,
  fallbackVariant = "paper",
  contentPadding,
  children,
  className = "",
  style,
  ...rest
}: NineSliceFrameProps) {
  const [imgError, setImgError] = useState(false);

  const sliceable = isNineSliceAsset(asset) && !imgError;

  // Dev-only guardrails: refuse to 9-slice an asset that must stay fixed-size.
  if (asset && !isNineSliceAsset(asset)) {
    warnMissingAssetOnce(
      `${asset.key}:nineSlice`,
      `quality=${asset.quality}; rendered as CSS fallback (not stretchable)`,
    );
  }

  const ns = sliceable ? asset!.nineSlice! : null;

  const frameVars = useMemo<NsVars>(() => {
    if (!ns || !asset) return {};
    return {
      "--wx-ns-src": `url("${asset.path}")`,
      "--wx-ns-slice": `${ns.top} ${ns.right} ${ns.bottom} ${ns.left} fill`,
      "--wx-ns-bw": `${ns.top}px ${ns.right}px ${ns.bottom}px ${ns.left}px`,
    };
  }, [asset, ns]);

  const computedMinW =
    minWidth ?? (ns ? (asset!.nineSlice!.left + asset!.nineSlice!.right) * 2 : undefined);
  const computedMinH =
    minHeight ?? (ns ? (asset!.nineSlice!.top + asset!.nineSlice!.bottom) * 2 : undefined);

  const mergedStyle: CSSProperties = {
    minWidth: computedMinW,
    minHeight: computedMinH,
    ...(sliceable ? frameVars : null),
    ...style,
  };

  const contentStyle: CSSProperties = {
    padding: contentPadding,
  };

  const dataDebug =
    asset && asset.quality === "needs-edit" ? "needs-edit" : undefined;

  return (
    <div
      className={
        `wx-frame ${sliceable ? "wx-nine-slice" : `wx-frame-fallback wx-frame-fallback--${fallbackVariant}`} ` +
        className
      }
      style={mergedStyle}
      data-asset={asset?.key}
      data-debug={dataDebug}
      {...rest}
    >
      {/* Hidden probe image lets us detect load failure and fall back. */}
      {sliceable && (
        <img
          src={asset!.path}
          alt=""
          aria-hidden="true"
          className="wx-nine-slice__probe"
          onError={() => setImgError(true)}
        />
      )}
      <div className="wx-frame__content" style={contentStyle}>
        {children}
      </div>
    </div>
  );
}
