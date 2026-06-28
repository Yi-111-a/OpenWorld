// Shared configuration for the unified input arbitration layer (Phase 3).
//
// Pure constants + types only — no React, no DOM access, no Phaser. The guards
// (input-guards.ts), the priority resolver (shortcut-priority.ts) and the single
// top-level listener (useGameShortcuts.ts) all read from here so the notion of
// "what counts as a game key / editable target / blocking overlay" lives in ONE
// place instead of being re-derived per component.

/** Movement keys that drive the Phaser-controlled character. Lower-cased. */
export const MOVEMENT_KEYS: ReadonlySet<string> = new Set([
  "w",
  "a",
  "s",
  "d",
  "arrowup",
  "arrowdown",
  "arrowleft",
  "arrowright",
]);

/** Unified HUD shortcut keys handled by the React arbiter (lower-cased). */
export const SHORTCUT_KEYS: ReadonlySet<string> = new Set([
  "escape",
  "q",
  "e",
  "f",
]);

/**
 * CSS selectors whose match (on the event target or an ancestor) means a rich
 * text editor owns the keystroke. Kept conservative; extend if a code/markdown
 * editor is ever embedded.
 */
export const EDITOR_CONTAINER_SELECTORS: readonly string[] = [
  '[data-wx-input-capture="true"]',
  ".monaco-editor",
  ".cm-editor", // CodeMirror 6
  ".CodeMirror", // CodeMirror 5
  '[role="textbox"]',
];

/**
 * Selectors that, if present anywhere in the document, indicate a blocking
 * overlay (modal / drawer) is open. Such overlays own Escape via their own
 * capture-phase `useOnEscape`, so the arbiter must defer to them.
 */
export const OVERLAY_ACTIVE_SELECTORS: readonly string[] = [
  ".wx-modal-overlay",
  ".wx-drawer-overlay",
  '[data-wx-overlay="true"]',
];
