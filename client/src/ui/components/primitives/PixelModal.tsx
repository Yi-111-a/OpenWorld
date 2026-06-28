import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PixelPanel } from "./PixelPanel";
import {
  getPortalRoot,
  useBodyScrollLock,
  useFocusTrap,
  useOnEscape,
  useReturnFocus,
} from "./overlay-utils";
import "./PixelModal.css";

export type PixelModalSize = "sm" | "md" | "lg" | "xl" | "full";

export interface PixelModalProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  size?: PixelModalSize;
  /** Click on the scrim closes (default true). */
  closeOnOverlayClick?: boolean;
  /** Accessible label when no visible title. */
  "aria-label"?: string;
  children?: ReactNode;
  className?: string;
}

/**
 * Centered modal dialog. Portal-mounted above the game, with Esc-to-close,
 * focus trap, focus restore, body scroll lock, and a scrim that never reaches
 * the Phaser canvas underneath.
 */
export function PixelModal({
  open,
  onClose,
  title,
  description,
  footer,
  size = "md",
  closeOnOverlayClick = true,
  "aria-label": ariaLabel,
  children,
  className = "",
}: PixelModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useRef(`wx-modal-title-${Math.random().toString(36).slice(2)}`).current;
  const descId = useRef(`wx-modal-desc-${Math.random().toString(36).slice(2)}`).current;

  useReturnFocus(open);
  useFocusTrap(dialogRef, open);
  useOnEscape(open, onClose);
  useBodyScrollLock(open);

  const root = getPortalRoot();
  if (!open || !root) return null;

  return createPortal(
    <div
      className="wx-root wx-modal-overlay"
      onMouseDown={(e) => {
        if (closeOnOverlayClick && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title ? undefined : ariaLabel}
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={`wx-modal wx-modal--${size} ${className}`}
      >
        <PixelPanel variant="paper" size="lg" className="wx-modal__panel">
          {(title || true) && (
            <div className="wx-modal__head">
              {title && (
                <h2 id={titleId} className="wx-modal__title wx-title-font">
                  {title}
                </h2>
              )}
              <button
                type="button"
                className="wx-modal__close"
                aria-label="Close"
                onClick={onClose}
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
          )}
          {description && (
            <p id={descId} className="wx-modal__desc">
              {description}
            </p>
          )}
          <div className="wx-modal__body">{children}</div>
          {footer && <div className="wx-modal__footer">{footer}</div>}
        </PixelPanel>
      </div>
    </div>,
    root,
  );
}
