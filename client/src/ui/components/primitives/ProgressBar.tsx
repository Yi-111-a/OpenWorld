import "./bars.css";

export interface ProgressBarProps {
  value: number | undefined | null;
  max?: number;
  label?: string;
  showValue?: boolean;
  /** Unknown-length progress (e.g. world generation kicking off). */
  indeterminate?: boolean;
  variant?: "neutral" | "quest" | "world";
  className?: string;
}

/**
 * Determinate/indeterminate progress. Distinct from StatBar — never use this
 * for HP/stamina semantics. Clamps out-of-range values.
 */
export function ProgressBar({
  value,
  max = 100,
  label,
  showValue = false,
  indeterminate = false,
  variant = "neutral",
  className = "",
}: ProgressBarProps) {
  const safeMax = Number.isFinite(max) && max > 0 ? max : 0;
  const raw = typeof value === "number" && Number.isFinite(value) ? value : 0;
  const ratio = safeMax > 0 ? Math.min(1, Math.max(0, raw / safeMax)) : 0;
  const pct = Math.round(ratio * 100);

  return (
    <div className={`wx-bar wx-bar--${variant} ${className}`}>
      {(label || showValue) && (
        <div className="wx-bar__head">
          {label && <span className="wx-bar__label">{label}</span>}
          {showValue && !indeterminate && (
            <span className="wx-bar__value">{pct}%</span>
          )}
        </div>
      )}
      <div
        className="wx-bar__track"
        role="progressbar"
        aria-label={label}
        aria-valuenow={indeterminate ? undefined : pct}
        aria-valuemin={indeterminate ? undefined : 0}
        aria-valuemax={indeterminate ? undefined : 100}
      >
        {indeterminate ? (
          <div className="wx-bar__fill wx-bar__fill--indeterminate" />
        ) : (
          <div className="wx-bar__fill" style={{ width: `${pct}%` }} />
        )}
      </div>
    </div>
  );
}
