import { useRef } from "react";
import { useInteractionUiState, useInteractionUiActions } from "../state/InteractionUiProvider";
import { useControlledCharacterId } from "../hooks/useControlledCharacter";
import { useCharactersList } from "../queries/character-queries";
import { useCharacterAnchor } from "../hooks/useCharacterAnchor";
import { useNearbyInteraction } from "../hooks/useNearbyInteraction";
import { CharacterSelectionMarker } from "../components/context/CharacterSelectionMarker";
import { CharacterNameTag } from "../components/context/CharacterNameTag";
import { InteractionPrompt } from "../components/context/InteractionPrompt";
import { CharacterProfileAdapter } from "../components/character/CharacterProfileAdapter";

// Transient, character-anchored selection UI (Phase 3/4 visual correction).
//
// A single click selects an NPC and shows ONLY a selection ring + a small name
// tag — NOT the old large CharacterAnchorCard (role/emotion/action/details). A
// compact "[F] interact" prompt appears next to the NPC only while possessing,
// the target is someone else, and it is within interaction range. Possess /
// release hints live in the bottom TutorialHint, not over the character. The
// large card + profile remain in code (CharacterProfileAdapter is still mounted
// for the mode-driven Details modal) but are never auto-shown on selection.
export function ContextLayer() {
  const { selectedCharacterId, mode } = useInteractionUiState();
  const { closeCharacterProfile } = useInteractionUiActions();
  const controlledId = useControlledCharacterId();
  const { data: characters = [] } = useCharactersList();
  const nearby = useNearbyInteraction(controlledId, selectedCharacterId, characters);

  const tagRef = useRef<HTMLDivElement>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  useCharacterAnchor(selectedCharacterId, tagRef, markerRef);

  const selectedChar = selectedCharacterId
    ? characters.find((c) => c.id === selectedCharacterId) ?? null
    : null;
  const isControlledSelf = !!selectedCharacterId && selectedCharacterId === controlledId;
  const showFPrompt = !!controlledId && !isControlledSelf && nearby.canAttemptInteraction;

  if (!selectedCharacterId) return null;

  return (
    <div className="wx-hud-layer" data-layer="context">
      <CharacterSelectionMarker ref={markerRef} controlled={isControlledSelf} />
      {/* The controlled character is represented by the Phase 2 HUD; no tag. */}
      {!isControlledSelf && (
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
            flexDirection: "column",
            alignItems: "center",
            gap: 4,
          }}
        >
          {selectedChar && <CharacterNameTag name={selectedChar.name} />}
          {showFPrompt && <InteractionPrompt variant="interact" />}
        </div>
      )}
      <CharacterProfileAdapter
        characterId={selectedCharacterId}
        open={mode === "character_profile"}
        onClose={closeCharacterProfile}
      />
    </div>
  );
}
