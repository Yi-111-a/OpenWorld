import "./QuantityStepper.css";

export interface QuantityStepperProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  onChange: (next: number) => void;
  /** Accessible names for the −/+ buttons and the value. */
  decreaseLabel?: string;
  increaseLabel?: string;
  valueLabel?: string;
  className?: string;
}

/** −/value/+ stepper. The +/− glyphs are DOM text, not the empty keycap art. */
export function QuantityStepper({
  value,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
  step = 1,
  disabled = false,
  onChange,
  decreaseLabel = "decrease",
  increaseLabel = "increase",
  valueLabel,
  className = "",
}: QuantityStepperProps) {
  const atMin = value <= min;
  const atMax = value >= max;
  const clamp = (n: number) => Math.min(max, Math.max(min, n));

  return (
    <div
      className={`wx-stepper ${className}`}
      role="group"
      aria-label={valueLabel}
    >
      <button
        type="button"
        className="wx-stepper__btn"
        aria-label={decreaseLabel}
        disabled={disabled || atMin}
        onClick={() => onChange(clamp(value - step))}
      >
        <span aria-hidden="true">−</span>
      </button>
      <span className="wx-stepper__value" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        className="wx-stepper__btn"
        aria-label={increaseLabel}
        disabled={disabled || atMax}
        onClick={() => onChange(clamp(value + step))}
      >
        <span aria-hidden="true">+</span>
      </button>
    </div>
  );
}
