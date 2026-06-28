import { useInteractionBusBridge } from "../hooks/useInteractionBusBridge";
import { useGameShortcuts } from "../input/useGameShortcuts";
import { useInteractionController } from "../input/InteractionController";
import { useInteractionUiState } from "../state/InteractionUiProvider";
import { useHudUiState } from "../state/HudUiProvider";
import { useControlledCharacterId } from "../hooks/useControlledCharacter";
import { InteractionPrompt } from "../components/context/InteractionPrompt";

// Hosts the unified input arbitration + the F-interaction surface (Phase 3).
//   - useInteractionBusBridge: single character_clicked / map_changed bridge.
//   - useGameShortcuts: the ONE top-level keyboard arbiter (Esc/Q/E/F + WASD
//     editable guard).
//   - InteractionPrompt: a single bottom-center "[F] talk" hint, shown only
//     while possessing with no character selected (the anchor card owns the F
//     affordance when a character IS selected, so this never duplicates it).
export function InteractionLayer() {
  useInteractionBusBridge();
  const { requestInteraction } = useInteractionController();
  useGameShortcuts({ onInteract: requestInteraction });

  const controlledId = useControlledCharacterId();
  const { selectedCharacterId } = useInteractionUiState();
  const hud = useHudUiState();

  const showPrompt =
    !!controlledId &&
    !selectedCharacterId &&
    !hud.systemMenuOpen &&
    !hud.eventFeedOpen;

  return showPrompt ? <InteractionPrompt variant="interact" /> : null;
}
