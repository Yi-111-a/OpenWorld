import { useRef, useEffect, type ReactNode } from "react";
import { PixelModal } from "./PixelModal";
import { PixelButton } from "./PixelButton";

export interface ConfirmDialogProps {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  /** A destructive confirm styles the confirm button as danger. */
  danger?: boolean;
  /** Where initial focus lands; defaults to the safe (cancel) button. */
  defaultFocus?: "confirm" | "cancel";
  onConfirm: () => void;
  onCancel: () => void;
}

/** Confirm/cancel dialog built on PixelModal. Focus defaults to the safe choice. */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  danger = false,
  defaultFocus = "cancel",
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const target = defaultFocus === "confirm" ? confirmRef : cancelRef;
    const id = requestAnimationFrame(() => target.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open, defaultFocus]);

  return (
    <PixelModal
      open={open}
      onClose={onCancel}
      size="sm"
      title={title}
      description={description}
      footer={
        <>
          <PixelButton ref={cancelRef} variant="secondary" onClick={onCancel}>
            {cancelLabel}
          </PixelButton>
          <PixelButton
            ref={confirmRef}
            variant={danger ? "danger" : "primary"}
            onClick={onConfirm}
          >
            {confirmLabel}
          </PixelButton>
        </>
      }
    />
  );
}
