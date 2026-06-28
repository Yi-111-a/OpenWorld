import { useRef } from "react";
import { useInteractionUiState, useInteractionUiActions } from "../state/InteractionUiProvider";
import { useControlledCharacterId } from "../hooks/useControlledCharacter";
import { useCharactersList } from "../queries/character-queries";
import { useCharacterAnchor } from "../hooks/useCharacterAnchor";
import { useNearbyInteraction } from "../hooks/useNearbyInteraction";
import { useInteractionController } from "../input/InteractionController";
import { CharacterSelectionMarker } from "../components/context/CharacterSelectionMarker";
import {
  CharacterAnchorCard,
  type AnchorInteractState,
} from "../components/context/CharacterAnchorCard";
import { CharacterProfileAdapter } from "../components/character/CharacterProfileAdapter";

// Transient, character-anchored UI (Phase 3): selection ring + lightweight
// anchor card + the active "Details" modal. A single-click selects; this layer
// shows the card — it never opens a large panel automatically.
export function ContextLayer() {
  const { selectedCharacterId, mode } = useInteractionUiState();
  const { openCharacterProfile, closeCharacterProfile } = useInteractionUiActions();
  const controlledId = useControlledCharacterId();
  const { data: characters = [] } = useCharactersList();
  const { requestInteraction, pending } = useInteractionController();

  const cardRef = useRef<HTMLDivElement>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  const anchor = useCharacterAnchor(selectedCharacterId, cardRef, markerRef);
  const nearby = useNearbyInteraction(controlledId, selectedCharacterId, characters);

  const selectedChar = selectedCharacterId
    ? characters.find((c) => c.id === selectedCharacterId) ?? null
    : null;

  const isControlledSelf = !!selectedCharacterId && selectedCharacterId === controlledId;
  let cardState: AnchorInteractState;
  if (isControlledSelf) cardState = "controlled_self";
  else if (!controlledId) cardState = "possess";
  else if (nearby.reason === "different_map" || nearby.reason === "missing_position")
    cardState = "unavailable";
  else if (nearby.canAttemptInteraction) cardState = "interact";
  else cardState = "approach";

  if (!selectedCharacterId) return null;

  return (
    <div className="wx-hud-layer" data-layer="context">
      <CharacterSelectionMarker ref={markerRef} controlled={isControlledSelf} />
      {selectedChar && (
        <CharacterAnchorCard
          ref={cardRef}
          name={selectedChar.name}
          role={selectedChar.role}
          emotion={selectedChar.emotion}
          currentAction={selectedChar.currentActionLabel || selectedChar.currentAction}
          placement={anchor.placement}
          state={cardState}
          interactPending={pending}
          onInteract={requestInteraction}
          onDetails={openCharacterProfile}
        />
      )}
      <CharacterProfileAdapter
        characterId={selectedCharacterId}
        open={mode === "character_profile"}
        onClose={closeCharacterProfile}
      />
    </div>
  );
}
