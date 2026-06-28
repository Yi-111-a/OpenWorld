import type { ReactNode } from "react";
import "./bars.css";

export interface StatBarProps {
  current: number | undefined | null;
  max: number | undefined | null;
  label?: string;
  icon?: ReactNode;
  showValue?: boolean;
  variant?: "hp" | "stamina" | "neutral";
  compact?: boolean;
  animate?: boolean;
  loading?: boolean;
  className?: string;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

/**
 * Health/stamina style bar. Fill is a pure CSS width (no per-value images).
 * Robust to current<0, current>max, max<=0, undefined, and loading.
 */
export function StatBar({
  current,
  max,
  label,
  icon,
  showValue = true,
  variant = "neutral",
  compact = false,
  animate = true,
  loading = false,
  className = "",
}: StatBarProps) {
  const hasValues =
    !loading &&
    typeof current === "number" &&
    typeof max === "number" &&
    Number.isFinite(current) &&
    Number.isFinite(max) &&
    max > 0;

  const ratio = hasValues ? clamp01((current as number) / (max as number)) : 0;
  const shownCurrent = hasValues
    ? Math.min(Math.max(current as number, 0), max as number)
    : null;

  const valueText = loading
    ? "…"
    : hasValues
      ? `${Math.round(shownCurrent as number)}/${Math.round(max as number)}`
      : "—";

  return (
    <div
      className={
        `wx-bar wx-bar--${variant}` +
        (compact ? " wx-bar--compact" : "") +
        (className ? ` ${className}` : "")
      }
      role="meter"
      aria-label={label}
      aria-valuenow={hasValues ? Math.round(shownCurrent as number) : undefined}
      aria-valuemin={0}
      aria-valuemax={hasValues ? Math.round(max as number) : undefined}
      aria-busy={loading || undefined}
    >
      {(label || icon) && !compact && (
        <div className="wx-bar__head">
          {icon && <span className="wx-bar__icon">{icon}</span>}
          {label && <span className="wx-bar__label">{label}</span>}
          {showValue && <span className="wx-bar__value">{valueText}</span>}
        </div>
      )}
      <div className={`wx-bar__track${loading ? " wx-bar__track--loading" : ""}`}>
        <div
          className="wx-bar__fill"
          style={{
            width: `${ratio * 100}%`,
            transition: animate
              ? "width var(--wx-motion-normal) var(--wx-ease-standard)"
              : "none",
          }}
        />
        {compact && showValue && (
          <span className="wx-bar__value wx-bar__value--inline">{valueText}</span>
        )}
      </div>
    </div>
  );
}
