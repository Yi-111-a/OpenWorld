import { memo, useState } from "react";
import type Phaser from "phaser";
import type { SimulationEvent } from "../../types/api";
import "../styles/index.css";
import "../styles/hud-layout.css";
import { EventBusProvider } from "../hooks/useEventBus";
import { LegacyActionsProvider } from "../hooks/useHudLegacyActions";
import { ControlledCharacterProvider } from "../hooks/useControlledCharacter";
import { GameTimeProvider } from "../hooks/useGameTime";
import { SimulationStatusProvider } from "../hooks/useSimulationStatus";
import { EventsProvider } from "../hooks/useUnreadEvents";
import { HudUiProvider } from "../state/HudUiProvider";
import { InteractionUiProvider } from "../state/InteractionUiProvider";
import { InteractionPauseProvider } from "../state/InteractionPauseProvider";
import { InteractionControllerProvider } from "../input/InteractionController";
import { DialogueInputProvider } from "../dialogue/dialogue-input";
import { DialogueSessionProvider } from "../dialogue/DialogueSessionProvider";
import { DialogueActionAdapter } from "../components/dialogue/DialogueActionAdapter";
import { DialogueEnrichment } from "../dialogue/DialogueEnrichment";
import { isRedesignedDialogueBoxEnabled } from "../config/ui-features";
import { ToastViewport } from "../components/primitives";
import type { HudLegacyActions } from "./hud-legacy-actions";
import { PersistentHudLayer } from "./PersistentHudLayer";
import { ContextLayer } from "./ContextLayer";
import { InteractionLayer } from "./InteractionLayer";
import { ModalLayer } from "./ModalLayer";
import { SystemLayer } from "./SystemLayer";

export interface GameUiRootProps {
  eventBus: Phaser.Events.EventEmitter;
  legacyActions: HudLegacyActions;
  /** The existing AppContent events array (single sim_event source). */
  events?: SimulationEvent[];
}

// Memoised layers: they take no changing props, so they never re-render when
// EventsProvider's value changes — only their context-consuming descendants do.
const Layers = memo(function Layers() {
  return (
    <>
      <PersistentHudLayer />
      <ContextLayer />
      <InteractionLayer />
      <ModalLayer />
      <SystemLayer />
    </>
  );
});

/**
 * Root of the redesigned game UI overlay. Full-bleed, transparent, and
 * pointer-events:none so empty areas pass mouse events through to the Phaser
 * canvas. Only real controls opt back into pointer-events:auto. Creates no
 * canvas and never touches Phaser internals.
 */
export function GameUiRoot({ eventBus, legacyActions, events = [] }: GameUiRootProps) {
  const [dialogueEnabled] = useState(() => isRedesignedDialogueBoxEnabled());
  return (
    <div className="wx-root wx-hud-root">
      <EventBusProvider eventBus={eventBus}>
        <LegacyActionsProvider actions={legacyActions}>
          <ControlledCharacterProvider>
            <GameTimeProvider>
              <SimulationStatusProvider>
                <EventsProvider events={events}>
                  <HudUiProvider>
                    <ToastViewport>
                      <InteractionUiProvider>
                        <InteractionPauseProvider>
                          <DialogueInputProvider>
                            {dialogueEnabled ? (
                              <DialogueSessionProvider>
                                <InteractionControllerProvider>
                                  <Layers />
                                </InteractionControllerProvider>
                                <DialogueActionAdapter />
                                <DialogueEnrichment />
                              </DialogueSessionProvider>
                            ) : (
                              <InteractionControllerProvider>
                                <Layers />
                              </InteractionControllerProvider>
                            )}
                          </DialogueInputProvider>
                        </InteractionPauseProvider>
                      </InteractionUiProvider>
                    </ToastViewport>
                  </HudUiProvider>
                </EventsProvider>
              </SimulationStatusProvider>
            </GameTimeProvider>
          </ControlledCharacterProvider>
        </LegacyActionsProvider>
      </EventBusProvider>
    </div>
  );
}
