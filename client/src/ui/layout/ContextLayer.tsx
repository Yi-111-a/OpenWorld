import { useRef } from "react";
import { useInteractionUiState, useInteractionUiActions } from "../state/InteractionUiProvider";
import { useControlledCharacterId } from "../hooks/useControlledCharacter";
import { useCharactersList } from "../queries/character-queries";
import { useCharacterAnchor } from "../hooks/useCharacterAnchor";
import { useNearbyInteraction } from "../hooks/useNearbyInteraction";
import { CharacterSelectionMarker } from "../components/context/CharacterSelectionMarker";
import { InteractionPrompt } from "../components/context/InteractionPrompt";
import { CharacterProfileAdapter } from "../components/character/CharacterProfileAdapter";

// Transient, character-anchored selection UI (Phase 3/4 visual correction).
//
// A single click selects an NPC and shows ONLY the yellow selection ring at the
// character's feet — no name tag, no box, no large CharacterAnchorCard. A plain
// "[F] 互动" text hint appears next to the NPC only while possessing, the target
// is someone else, and it is within interaction range. Possess / release hints
// live in the bottom TutorialHint. The large card + profile remain in code
// (CharacterProfileAdapter is still mounted for the mode-driven Details modal)
// but are never auto-shown on selection.
export function ContextLayer() {
  const { selectedCharacterId, mode } = useInteractionUiState();
  const { closeCharacterProfile } = useInteractionUiActions();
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
      {showFPrompt && (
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
          }}
        >
          <InteractionPrompt />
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
