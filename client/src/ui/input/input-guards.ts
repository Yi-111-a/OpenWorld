// DOM-facing guards for the unified input arbitration layer (Phase 3).
//
// These answer two questions the arbiter needs at keydown time:
//   1. Is the keystroke "owned" by a text field? (don't run game shortcuts, and
//      block movement keys from reaching Phaser).
//   2. Is a blocking overlay (modal/drawer) open? (defer Escape to it).
//
// No React, no event bus, no Phaser, no window.__WX*__ access.

import {
  EDITOR_CONTAINER_SELECTORS,
  MOVEMENT_KEYS,
  OVERLAY_ACTIVE_SELECTORS,
} from "./input-context";

/**
 * True when `target` is a text-entry surface: <input> (non-button types),
 * <textarea>, <select>, contenteditable, role=textbox, or inside a known editor
 * container / an element explicitly marked `data-wx-input-capture="true"`.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof Element)) return false;
  const el = target as HTMLElement;

  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    // Buttons/checkboxes/radios are not text entry; everything else is treated
    // as editable to be safe.
    const type = (el as HTMLInputElement).type;
    return type !== "button" && type !== "checkbox" && type !== "radio" &&
      type !== "submit" && type !== "reset" && type !== "range" && type !== "color";
  }

  // Check the attribute directly (not just the computed property) so detached /
  // not-yet-connected nodes are detected too.
  const ce = el.getAttribute("contenteditable");
  if (el.isContentEditable || ce === "" || ce === "true" || ce === "plaintext-only")
    return true;

  for (const selector of EDITOR_CONTAINER_SELECTORS) {
    if (el.closest(selector)) return true;
  }
  return false;
}

/** True when a modal/drawer overlay is mounted anywhere in the document. */
export function isModalInteractionActive(doc: Document = document): boolean {
  for (const selector of OVERLAY_ACTIVE_SELECTORS) {
    if (doc.querySelector(selector)) return true;
  }
  return false;
}

/** Lower-cased key name; `event.key` normalised so callers compare to one form. */
export function normalizeKey(key: string): string {
  return key.length === 1 ? key.toLowerCase() : key.toLowerCase();
}

/** True when a HUD shortcut should be ignored because a text field is focused. */
export function shouldIgnoreGameShortcut(event: KeyboardEvent): boolean {
  return isEditableTarget(event.target);
}

/**
 * True when a *movement* key event should be prevented from reaching Phaser
 * because a text field is focused (the player is typing WASD, not walking).
 * Non-movement keys are never blocked by this guard.
 */
export function shouldBlockPhaserKeyboard(event: KeyboardEvent): boolean {
  if (!isEditableTarget(event.target)) return false;
  return MOVEMENT_KEYS.has(normalizeKey(event.key));
}
