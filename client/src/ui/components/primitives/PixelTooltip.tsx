import {
  useCallback,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { getPortalRoot } from "./overlay-utils";
import "./PixelTooltip.css";

type Placement = "top" | "right" | "bottom" | "left";

export interface PixelTooltipProps {
  content: ReactNode;
  placement?: Placement;
  delay?: number;
  /** Single interactive trigger element. */
  children: ReactNode;
  className?: string;
}

interface Pos {
  top: number;
  left: number;
  placement: Placement;
}

/**
 * Accessible tooltip shown on hover AND keyboard focus, after a short delay,
 * flipping at screen edges. Never the sole source of info — triggers keep their
 * own labels.
 */
export function PixelTooltip({
  content,
  placement = "top",
  delay = 350,
  children,
  className = "",
}: PixelTooltipProps) {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  const id = useId();

  const compute = useCallback((): Pos => {
    const el = triggerRef.current;
    const rect = el?.getBoundingClientRect?.() ?? {
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
    };
    const margin = 8;
    const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
    const vh = typeof window !== "undefined" ? window.innerHeight : 768;
    let place = placement;
    // Edge flips.
    if (place === "top" && rect.top < 48) place = "bottom";
    else if (place === "bottom" && rect.bottom > vh - 48) place = "top";
    else if (place === "left" && rect.left < 160) place = "right";
    else if (place === "right" && rect.right > vw - 160) place = "left";

    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    switch (place) {
      case "bottom":
        return { top: rect.bottom + margin, left: cx, placement: place };
      case "left":
        return { top: cy, left: rect.left - margin, placement: place };
      case "right":
        return { top: cy, left: rect.right + margin, placement: place };
      case "top":
      default:
        return { top: rect.top - margin, left: cx, placement: place };
    }
  }, [placement]);

  const show = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setPos(compute()), delay);
  }, [compute, delay]);

  const hide = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setPos(null);
  }, []);

  const root = getPortalRoot();

  return (
    <span
      ref={triggerRef}
      className={`wx-tooltip-trigger ${className}`}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocusCapture={show}
      onBlurCapture={hide}
      aria-describedby={pos ? id : undefined}
    >
      {children}
      {pos &&
        root &&
        createPortal(
          <div
            id={id}
            role="tooltip"
            className={`wx-root wx-tooltip wx-tooltip--${pos.placement}`}
            style={{ top: pos.top, left: pos.left }}
          >
            {content}
          </div>,
          root,
        )}
    </span>
  );
}
