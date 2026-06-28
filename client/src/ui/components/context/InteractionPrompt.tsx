import { useTranslation } from "react-i18next";
import { KeyboardHint } from "../primitives/KeyboardHint";

// Bottom-center hint for the primary available action while possessing but with
// no character selected (the anchor card already shows F when one IS selected,
// so this never duplicates it). Presentation only: pointer-events:none, single
// instance, hidden by the parent when a dialogue/modal/drawer is up or when not
// possessing.

export interface InteractionPromptProps {
  variant: "interact" | "approach";
}

export function InteractionPrompt({ variant }: InteractionPromptProps) {
  const { t } = useTranslation();
  return (
    <div
      data-testid="interaction-prompt"
      style={{
        position: "fixed",
        bottom: 96,
        left: "50%",
        transform: "translateX(-50%)",
        pointerEvents: "none",
        zIndex: 55,
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "6px 12px",
        borderRadius: 10,
        background: "rgba(20,18,14,0.72)",
        color: "#f3e8c8",
        fontSize: 13,
        boxShadow: "0 2px 10px rgba(0,0,0,0.4)",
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
