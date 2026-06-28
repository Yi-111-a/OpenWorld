import type { HTMLAttributes, ReactNode } from "react";
import "./ScrollArea.css";

export interface ScrollAreaProps extends HTMLAttributes<HTMLDivElement> {
  /** Scroll axis; defaults to vertical. */
  axis?: "y" | "x" | "both";
  maxHeight?: number | string;
  children: ReactNode;
}

/**
 * Native-scrolling container with a decorative wood scrollbar. Keeps wheel,
 * keyboard, and touch scrolling intact (no JS scroll hijacking).
 */
export function ScrollArea({
  axis = "y",
  maxHeight,
  className = "",
  style,
  children,
  ...rest
}: ScrollAreaProps) {
  return (
    <div
      className={`wx-scroll wx-scroll--${axis} ${className}`}
      style={{ maxHeight, ...style }}
      tabIndex={0}
      {...rest}
    >
      {children}
    </div>
  );
}
