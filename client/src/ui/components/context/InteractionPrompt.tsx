import { useTranslation } from "react-i18next";
import { KeyboardHint } from "../primitives/KeyboardHint";

// Tiny "[F] interact" prompt anchored near the selected NPC (Phase 3/4 visual
// correction). Inline + compact (~80–110×30–40px parchment pill), NOT a big
// card. Presentation only: pointer-events:none; the parent positions it and
// hides it when not applicable.

export interface InteractionPromptProps {
  variant: "interact" | "approach";
}

export function InteractionPrompt({ variant }: InteractionPromptProps) {
  const { t } = useTranslation();
  return (
    <div
      data-testid="interaction-prompt"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        pointerEvents: "none",
        padding: "3px 9px",
        borderRadius: 8,
        background: "rgba(244,232,196,0.94)",
        border: "1px solid rgba(120,90,50,0.55)",
        color: "#3a2a16",
        fontSize: 12,
        lineHeight: 1,
        whiteSpace: "nowrap",
        boxShadow: "0 2px 6px rgba(0,0,0,0.3)",
      }}
    >
      {variant === "interact" ? (
        <>
          <KeyboardHint keyLabel="F" />
          <span>{t("ui.character.interact")}</span>
        </>
      ) : (
        <span>{t("ui.character.approachToInteract")}</span>
      )}
    </div>
  );
}
