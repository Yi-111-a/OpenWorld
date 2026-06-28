import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  getPortalRoot,
  useBodyScrollLock,
  useFocusTrap,
  useOnEscape,
  useReturnFocus,
} from "./overlay-utils";
import "./PixelDrawer.css";

export type DrawerDirection = "left" | "right" | "bottom";

export interface PixelDrawerProps {
  open: boolean;
  onClose: () => void;
  direction?: DrawerDirection;
  title?: ReactNode;
  closeOnOverlayClick?: boolean;
  "aria-label"?: string;
  children?: ReactNode;
  className?: string;
}

/** Edge drawer with Esc-to-close, focus trap, and scroll lock. */
export function PixelDrawer({
  open,
  onClose,
  direction = "right",
  title,
  closeOnOverlayClick = true,
  "aria-label": ariaLabel,
  children,
  className = "",
}: PixelDrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useRef(`wx-drawer-${Math.random().toString(36).slice(2)}`).current;

  useReturnFocus(open);
  useFocusTrap(panelRef, open);
  useOnEscape(open, onClose);
  useBodyScrollLock(open);

  const root = getPortalRoot();
  if (!open || !root) return null;

  return createPortal(
    <div
      className="wx-root wx-drawer-overlay"
      onMouseDown={(e) => {
        if (closeOnOverlayClick && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title ? undefined : ariaLabel}
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className={`wx-drawer wx-drawer--${direction} ${className}`}
      >
        <div className="wx-drawer__head">
          {title && (
            <h2 id={titleId} className="wx-drawer__title wx-title-font">
              {title}
            </h2>
          )}
          <button
            type="button"
            className="wx-drawer__close"
            aria-label="Close"
            onClick={onClose}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <div className="wx-drawer__body">{children}</div>
      </div>
    </div>,
    root,
  );
}
