import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { getPortalRoot } from "./overlay-utils";
import "./Toast.css";

export type ToastVariant =
  | "success"
  | "error"
  | "warning"
  | "info"
  | "quest"
  | "combat";

export interface ToastOptions {
  variant?: ToastVariant;
  title: string;
  description?: string;
  /** Override auto-dismiss ms; errors default longer. */
  duration?: number;
}

interface ToastRecord extends Required<Omit<ToastOptions, "duration">> {
  id: number;
  duration: number;
  count: number;
}

const MAX_VISIBLE = 4;
const DEFAULT_DURATION = 4000;
const ERROR_DURATION = 7000;

interface ToastApi {
  toast: (opts: ToastOptions) => void;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    // Safe no-op outside a provider (keeps unit tests of leaf components simple).
    return { toast: () => {}, dismiss: () => {} };
  }
  return ctx;
}

/** Presentational toast card (also used directly in the UI Preview). */
export function Toast({
  variant = "info",
  title,
  description,
  count = 1,
  onClose,
}: {
  variant?: ToastVariant;
  title: string;
  description?: string;
  count?: number;
  onClose?: () => void;
}) {
  return (
    <div className={`wx-toast wx-toast--${variant}`} role="status">
      <span className="wx-toast__bar" aria-hidden="true" />
      <div className="wx-toast__body">
        <p className="wx-toast__title">
          {title}
          {count > 1 && <span className="wx-toast__count">×{count}</span>}
        </p>
        {description && <p className="wx-toast__desc">{description}</p>}
      </div>
      {onClose && (
        <button
          type="button"
          className="wx-toast__close"
          aria-label="Close"
          onClick={onClose}
        >
          <span aria-hidden="true">×</span>
        </button>
      )}
    </div>
  );
}

/**
 * Provider + portal viewport. Wrap a surface in <ToastViewport> and call
 * useToast().toast(...). Caps at 4 visible, merges duplicate messages, gives
 * errors a longer life, and never uses window.alert.
 */
export function ToastViewport({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastRecord[]>([]);
  const nextId = useRef(1);
  const timers = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    const tm = timers.current.get(id);
    if (tm) {
      clearTimeout(tm);
      timers.current.delete(id);
    }
  }, []);

  const toast = useCallback(
    (opts: ToastOptions) => {
      const variant = opts.variant ?? "info";
      const duration =
        opts.duration ?? (variant === "error" ? ERROR_DURATION : DEFAULT_DURATION);
      setToasts((prev) => {
        // Merge an identical, still-visible message.
        const dupIdx = prev.findIndex(
          (t) =>
            t.variant === variant &&
            t.title === opts.title &&
            t.description === (opts.description ?? ""),
        );
        if (dupIdx >= 0) {
          const merged = [...prev];
          merged[dupIdx] = { ...merged[dupIdx], count: merged[dupIdx].count + 1 };
          return merged;
        }
        const record: ToastRecord = {
          id: nextId.current++,
          variant,
          title: opts.title,
          description: opts.description ?? "",
          duration,
          count: 1,
        };
        const next = [...prev, record];
        // Drop oldest beyond the cap.
        return next.slice(Math.max(0, next.length - MAX_VISIBLE));
      });
    },
    [],
  );

  // (Re)arm auto-dismiss timers whenever the set changes.
  useEffect(() => {
    toasts.forEach((t) => {
      if (timers.current.has(t.id)) return;
      const tm = setTimeout(() => dismiss(t.id), t.duration);
      timers.current.set(t.id, tm);
    });
  }, [toasts, dismiss]);

  useEffect(() => {
    const map = timers.current;
    return () => {
      map.forEach((tm) => clearTimeout(tm));
      map.clear();
    };
  }, []);

  const api = useMemo<ToastApi>(() => ({ toast, dismiss }), [toast, dismiss]);
  const root = getPortalRoot();

  return (
    <ToastContext.Provider value={api}>
      {children}
      {root &&
        createPortal(
          <div
            className="wx-root wx-toast-viewport"
            role="region"
            aria-label="Notifications"
            aria-live="polite"
          >
            {toasts.map((t) => (
              <Toast
                key={t.id}
                variant={t.variant}
                title={t.title}
                description={t.description || undefined}
                count={t.count}
                onClose={() => dismiss(t.id)}
              />
            ))}
          </div>,
          root,
        )}
    </ToastContext.Provider>
  );
}
