import { useInteractionBusBridge } from "../hooks/useInteractionBusBridge";
import { useGameShortcuts } from "../input/useGameShortcuts";
import { useInteractionController } from "../input/InteractionController";

// Hosts the unified input arbitration + the F-interaction wiring (Phase 3).
//   - useInteractionBusBridge: single character_clicked / map_changed bridge.
//   - useGameShortcuts: the ONE top-level keyboard arbiter (Esc/Q/E/F + WASD
//     editable/dialogue guards).
// The "[F] interact" affordance now lives next to the selected NPC (ContextLayer
// CharacterNameTag + InteractionPrompt), not in a bottom-center bar.
export function InteractionLayer() {
  useInteractionBusBridge();
  const { requestInteraction } = useInteractionController();
  useGameShortcuts({ onInteract: requestInteraction });
  return null;
}
