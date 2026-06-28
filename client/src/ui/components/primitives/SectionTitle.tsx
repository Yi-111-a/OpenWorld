import type { ReactNode } from "react";
import "./misc.css";

export interface SectionTitleProps {
  children: ReactNode;
  icon?: ReactNode;
  /** Optional trailing controls (e.g. a "see all" button). */
  action?: ReactNode;
  as?: "h2" | "h3" | "h4";
  className?: string;
}

/** Titled section header in the title typeface, with an underline rule. */
export function SectionTitle({
  children,
  icon,
  action,
  as: Tag = "h3",
  className = "",
}: SectionTitleProps) {
  return (
    <div className={`wx-section-title ${className}`}>
      <Tag className="wx-section-title__heading wx-title-font">
        {icon && <span className="wx-section-title__icon">{icon}</span>}
        <span>{children}</span>
      </Tag>
      {action && <div className="wx-section-title__action">{action}</div>}
    </div>
  );
}
