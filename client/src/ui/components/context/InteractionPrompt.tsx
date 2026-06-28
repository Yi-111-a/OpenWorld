import { useTranslation } from "react-i18next";

// Minimal "[F] 互动" affordance shown next to a selected, in-range NPC while
// possessing. PLAIN bracketed text — NO keycap sprite/texture, NO wood frame,
// NO panel. Just legible text over the map. The F interaction itself is driven
// by the unified keyboard arbiter, never by this (pointer-events:none) hint.
export function InteractionPrompt() {
  const { t } = useTranslation();
  return (
    <span
      data-testid="interaction-prompt"
      aria-hidden="true"
      style={{
        pointerEvents: "none",
        whiteSpace: "nowrap",
        fontSize: 13,
        fontWeight: 700,
        letterSpacing: 0.2,
        color: "#fff3c4",
        textShadow: "0 1px 3px rgba(0,0,0,0.95), 0 0 2px rgba(0,0,0,0.95)",
      }}
    >
      [F] {t("ui.character.interact")}
    </span>
  );
}
