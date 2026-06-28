import "./misc.css";

export interface DividerProps {
  orientation?: "horizontal" | "vertical";
  label?: string;
  className?: string;
}

/** A simple themed rule. With a label it becomes a captioned separator. */
export function Divider({
  orientation = "horizontal",
  label,
  className = "",
}: DividerProps) {
  if (orientation === "vertical") {
    return (
      <span
        className={`wx-divider wx-divider--vertical ${className}`}
        role="separator"
        aria-orientation="vertical"
      />
    );
  }
  if (label) {
    return (
      <div className={`wx-divider wx-divider--labelled ${className}`} role="separator">
        <span className="wx-divider__line" />
        <span className="wx-divider__label">{label}</span>
        <span className="wx-divider__line" />
      </div>
    );
  }
  return (
    <hr className={`wx-divider wx-divider--horizontal ${className}`} />
  );
}
