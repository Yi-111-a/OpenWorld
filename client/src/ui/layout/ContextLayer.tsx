import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { useInteractionUiState, useInteractionUiActions } from "../state/InteractionUiProvider";
import { useControlledCharacterId } from "../hooks/useControlledCharacter";
import { useCharactersList } from "../queries/character-queries";
import { useCharacterAnchor } from "../hooks/useCharacterAnchor";
import { useNearbyInteraction } from "../hooks/useNearbyInteraction";
import { CharacterSelectionMarker } from "../components/context/CharacterSelectionMarker";
import { InteractionPrompt } from "../components/context/InteractionPrompt";
import { CharacterProfileAdapter } from "../components/character/CharacterProfileAdapter";
import { PixelButton } from "../components/primitives/PixelButton";

// Transient, character-anchored selection UI (Phase 3/4 visual correction).
//
// A single click selects an NPC and shows the yellow selection ring at the
// character's feet — no name tag, no box, no large CharacterAnchorCard. A plain
// "[F] 互动" text hint appears next to the NPC only while possessing, the target
// is someone else, and it is within interaction range. Possess / release hints
// live in the bottom TutorialHint.
//
// WX-UX-REQ-004：选中时在同一锚点渲染一枚小「详情」按钮 —— 这是 Phase 3 注释里
// "a dedicated entry returns in a later phase" 的那个入口：它 dispatch 既有
// openCharacterProfile（InteractionUiProvider 已有动作+测试），打开既有
// CharacterProfileAdapter 模态（内含 CharacterDetail：历史/记忆/日记）。
export function ContextLayer() {
  const { t } = useTranslation();
  const { selectedCharacterId, mode } = useInteractionUiState();
  const { closeCharacterProfile, openCharacterProfile } = useInteractionUiActions();
  const controlledId = useControlledCharacterId();
  const { data: characters = [] } = useCharactersList();
  const nearby = useNearbyInteraction(controlledId, selectedCharacterId, characters);

  const tagRef = useRef<HTMLDivElement>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  useCharacterAnchor(selectedCharacterId, tagRef, markerRef);

  const isControlledSelf = !!selectedCharacterId && selectedCharacterId === controlledId;
  const showFPrompt = !!controlledId && !isControlledSelf && nearby.canAttemptInteraction;

  if (!selectedCharacterId) return null;

  return (
    <div className="wx-hud-layer" data-layer="context">
      {/* Selection = just the foot ring (the Phase 2 HUD covers the controlled
          character). No name tag, no box. */}
      <CharacterSelectionMarker ref={markerRef} controlled={isControlledSelf} />
      <div
        ref={tagRef}
        className="wx-sel-tag"
        data-testid="character-selection-tag"
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          visibility: "hidden",
          pointerEvents: "none",
          zIndex: 60,
          display: "flex",
          alignItems: "center",
          gap: 6,
        }}
      >
        {showFPrompt && <InteractionPrompt />}
        {/* 详情入口：pointerEvents 仅按钮自身开启，提示文本保持不可点。 */}
        <span style={{ pointerEvents: "auto" }} onMouseDown={(e) => e.stopPropagation()}>
          <PixelButton
            size="sm"
            variant="ghost"
            data-testid="selection-details"
            onClick={openCharacterProfile}
          >
            {t("ui.character.details")}
          </PixelButton>
        </span>
      </div>
      <CharacterProfileAdapter
        characterId={selectedCharacterId}
        open={mode === "character_profile"}
        onClose={closeCharacterProfile}
      />
    </div>
  );
}
