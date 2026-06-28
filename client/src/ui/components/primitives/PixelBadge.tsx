import type { ReactNode } from "react";
import "./PixelBadge.css";

export type PixelBadgeVariant =
  | "neutral"
  | "friendly"
  | "wary"
  | "success"
  | "warning"
  | "danger"
  | "quest"
  | "reputation";

export interface PixelBadgeProps {
  variant?: PixelBadgeVariant;
  icon?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** Small status pill. Text is DOM content (never baked into art). */
export function PixelBadge({
  variant = "neutral",
  icon,
  className = "",
  children,
}: PixelBadgeProps) {
  return (
    <span className={`wx-badge wx-badge--${variant} ${className}`}>
      {icon && <span className="wx-badge__icon">{icon}</span>}
      <span className="wx-badge__label">{children}</span>
    </span>
  );
}
