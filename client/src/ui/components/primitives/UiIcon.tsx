import { useState, type CSSProperties } from "react";
import {
  getSemanticIcon,
  type SemanticIconName,
} from "../../theme/icon-semantic-map";
import { warnMissingAssetOnce } from "../../theme/asset-utils";
import "./UiIcon.css";

export interface UiIconProps {
  /** Semantic name only — business code never passes a raw image path. */
  name: SemanticIconName;
  size?: "sm" | "md" | "lg" | number;
  /** Accessible label; required unless `decorative`. */
  label?: string;
  decorative?: boolean;
  className?: string;
}

const SIZE_VAR: Record<"sm" | "md" | "lg", string> = {
  sm: "var(--wx-icon-size-sm)",
  md: "var(--wx-icon-size-md)",
  lg: "var(--wx-icon-size-lg)",
};

function resolveSize(size: UiIconProps["size"]): string {
  if (typeof size === "number") return `${size}px`;
  return SIZE_VAR[size ?? "md"];
}

/**
 * Square, semantically-named icon. Decorative icons are aria-hidden; meaningful
 * icons require a label. A failed image shows a stable CSS fallback, never a
 * broken-image glyph. Alias mappings expose `data-confidence` so the UI Preview
 * can flag them — normal UI shows no technical markings.
 */
export function UiIcon({
  name,
  size = "md",
  label,
  decorative = false,
  className = "",
}: UiIconProps) {
  const [errored, setErrored] = useState(false);
  const entry = getSemanticIcon(name);

  if (!decorative && !label) {
    warnMissingAssetOnce(
      `icon:${name}:label`,
      "non-decorative UiIcon is missing a label",
    );
  }

  const dimension = resolveSize(size);
  const boxStyle: CSSProperties = { width: dimension, height: dimension };

  const a11y = decorative
    ? ({ "aria-hidden": true } as const)
    : ({ role: "img", "aria-label": label ?? name } as const);

  return (
    <span
      className={`wx-icon ${className}`}
      style={boxStyle}
      data-confidence={entry.confidence}
      data-icon={name}
      {...a11y}
    >
      {errored ? (
        <span className="wx-icon__fallback" aria-hidden="true" />
      ) : (
        <img
          className="wx-icon__img"
          src={entry.asset.path}
          alt=""
          draggable={false}
          onError={() => setErrored(true)}
        />
      )}
    </span>
  );
}
