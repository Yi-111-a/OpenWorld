// Shared, reusable hooks for portal-based overlays (modal / drawer / tooltip /
// toast). No gameplay coupling. Listeners are always cleaned up on unmount /
// deactivation, and a single portal root node is reused across overlays.

import { useEffect, useRef } from "react";

const PORTAL_ID = "wx-portal-root";

/** Get (or lazily create) the single shared portal mount node under <body>. */
export function getPortalRoot(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  let node = document.getElementById(PORTAL_ID);
  if (!node) {
    node = document.createElement("div");
    node.id = PORTAL_ID;
    document.body.appendChild(node);
  }
  return node;
}

const FOCUSABLE =
  'a[href],button:not([disabled]),textarea,input,select,[tabindex]:not([tabindex="-1"])';

/**
 * Trap Tab focus inside `ref` while `active`. On activation, focus the first
 * focusable (or the container). The caller restores prior focus on close.
 */
export function useFocusTrap(
  ref: React.RefObject<HTMLElement | null>,
  active: boolean,
) {
  useEffect(() => {
    if (!active) return;
    const node = ref.current;
    if (!node) return;

    const focusables = () =>
      Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );

    const first = focusables()[0];
    (first ?? node).focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) {
        e.preventDefault();
        node.focus();
        return;
      }
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      const activeEl = document.activeElement;
      if (e.shiftKey && activeEl === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && activeEl === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    };

    node.addEventListener("keydown", onKeyDown);
    return () => node.removeEventListener("keydown", onKeyDown);
  }, [ref, active]);
}

/** Call `handler` when Escape is pressed while `active`. */
export function useOnEscape(active: boolean, handler: () => void) {
  const saved = useRef(handler);
  saved.current = handler;
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        saved.current();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [active]);
}

/** Lock <body> scroll while `active`; restore on close. */
export function useBodyScrollLock(active: boolean) {
  useEffect(() => {
    if (!active || typeof document === "undefined") return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [active]);
}

/** Remember the focused element while `active` turns on; restore when it ends. */
export function useReturnFocus(active: boolean) {
  const prevFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (active) {
      prevFocus.current = document.activeElement as HTMLElement | null;
    } else if (prevFocus.current) {
      prevFocus.current.focus?.();
      prevFocus.current = null;
    }
  }, [active]);
}
