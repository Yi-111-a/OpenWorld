import { KeyboardHint } from "../primitives/KeyboardHint";

// Minimal "[F]" affordance shown next to a selected, in-range NPC while
// possessing (Phase 3/4 fix). Just a small keycap — NO label text, NO
// parchment/wood card, NO panel wrapper. The F interaction itself is driven by
// the unified keyboard arbiter, never by this (pointer-events:none) hint.
export function InteractionPrompt() {
  return (
    <span
      data-testid="interaction-prompt"
      aria-hidden="true"
      style={{ display: "inline-flex", pointerEvents: "none" }}
    >
      <KeyboardHint keyLabel="F" />
    </span>
  );
}
