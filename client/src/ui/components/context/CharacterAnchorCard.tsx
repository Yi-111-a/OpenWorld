import { forwardRef } from "react";
import { useTranslation } from "react-i18next";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { NineSliceFrame } from "../primitives/NineSliceFrame";
import { PixelButton } from "../primitives/PixelButton";
import { KeyboardHint } from "../primitives/KeyboardHint";
import type { AnchorPlacement } from "../../utils/calculateAnchorPlacement";

// Lightweight, character-anchored card shown on single-click (replaces the old
// auto-opening large panels). Positioned by useCharacterAnchor via a transform
// on the forwarded ref. Presentation only: all interaction context is resolved
// by the parent and passed in; the card just renders the right state.

const FRAME = worldxWoodAssets.dialogue.characterAnchorFrame;

/** What the controlled player can do with this target right now. */
export type AnchorInteractState =
  | "possess" // not controlling anyone yet → offer possession (no F)
  | "controlled_self" // this IS the controlled character → offer release
  | "interact" // controlling someone else, target in range → F to talk
  | "approach" // controlling someone else, target too far → get closer
  | "unavailable"; // cross-map / missing data → no valid action

export interface CharacterAnchorCardProps {
  name: string;
  role?: string | null;
  emotion?: string | null;
  currentAction?: string | null;
  placement: AnchorPlacement;
  state: AnchorInteractState;
  interactPending?: boolean;
  onInteract?: () => void;
  onDetails: () => void;
}

export const CharacterAnchorCard = forwardRef<HTMLDivElement, CharacterAnchorCardProps>(
  function CharacterAnchorCard(
    { name, role, emotion, currentAction, placement, state, interactPending, onInteract, onDetails },
    ref,
  ) {
    const { t } = useTranslation();

    const subtitle = [role, emotion ? `${emotion}` : null].filter(Boolean).join(" · ");

    return (
      <div
        ref={ref}
        className="wx-anchor-card"
        data-placement={placement}
        data-testid="character-anchor-card"
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          width: "min(240px, calc(100vw - 24px))",
          visibility: "hidden",
          pointerEvents: "auto",
          zIndex: 60,
        }}
        // A click on the card must never fall through to the Phaser canvas.
        onMouseDown={(e) => e.stopPropagation()}
      >
        <NineSliceFrame asset={FRAME} fallbackVariant="paper" contentPadding={12}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div className="wx-title-font" style={{ fontSize: 16, fontWeight: 700, lineHeight: 1.2 }}>
              {name}
            </div>

            {state === "controlled_self" ? (
              <div style={{ fontSize: 12, opacity: 0.85 }}>{t("ui.character.currentlyControlled")}</div>
            ) : (
              subtitle && (
                <div style={{ fontSize: 12, opacity: 0.8, lineHeight: 1.3 }}>{subtitle}</div>
              )
            )}

            {currentAction && state !== "controlled_self" && (
              <div style={{ fontSize: 11, opacity: 0.6 }}>
                {t("ui.character.currentAction")}: {currentAction}
              </div>
            )}

            <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4, flexWrap: "wrap" }}>
              {state === "interact" && (
                <PixelButton
                  size="sm"
                  variant="primary"
                  loading={interactPending}
                  data-testid="anchor-interact"
                  onClick={onInteract}
                  icon={<KeyboardHint keyLabel="F" />}
                >
                  {t("ui.character.interact")}
                </PixelButton>
              )}
              {state === "approach" && (
                <span style={{ fontSize: 12, opacity: 0.8 }} data-testid="anchor-approach">
                  {t("ui.character.approachToInteract")}
                </span>
              )}
              {state === "unavailable" && (
                <span style={{ fontSize: 12, opacity: 0.7 }} data-testid="anchor-unavailable">
                  {t("ui.character.unavailable")}
                </span>
              )}

              <PixelButton size="sm" variant="ghost" data-testid="anchor-details" onClick={onDetails}>
                {t("ui.character.details")}
              </PixelButton>
            </div>

            <div style={{ fontSize: 11, opacity: 0.55 }}>
              {state === "controlled_self"
                ? t("ui.character.release")
                : state === "possess"
                  ? t("ui.character.possess")
                  : null}
            </div>
          </div>
        </NineSliceFrame>
      </div>
    );
  },
);
