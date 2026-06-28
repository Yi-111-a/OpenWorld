import type Phaser from "phaser";
import "../styles/index.css";
import "../styles/hud-layout.css";
import { EventBusProvider } from "../hooks/useEventBus";
import { HudUiProvider } from "../state/HudUiProvider";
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
}

/**
 * Root of the redesigned game UI overlay. Full-bleed, transparent, and
 * pointer-events:none so empty areas pass mouse events through to the Phaser
 * canvas underneath. Only real controls opt back into pointer-events:auto.
 *
 * It does NOT create a canvas, size Phaser, or touch Phaser internals — it only
 * provides the event bus, HUD UI state, and toasts to the layer tree.
 */
export function GameUiRoot({ eventBus, legacyActions }: GameUiRootProps) {
  return (
    <div className="wx-root wx-hud-root">
      <EventBusProvider eventBus={eventBus}>
        <HudUiProvider>
          <ToastViewport>
            <PersistentHudLayer legacyActions={legacyActions} />
            <ContextLayer />
            <InteractionLayer />
            <ModalLayer legacyActions={legacyActions} />
            <SystemLayer legacyActions={legacyActions} />
          </ToastViewport>
        </HudUiProvider>
      </EventBusProvider>
    </div>
  );
}
