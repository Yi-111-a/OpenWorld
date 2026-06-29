/* Shared test helpers for HUD components. Not a test file itself (no `.test`),
 * and lives under __tests__/ so the app build excludes it. */
import type { ReactNode } from "react";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { EventBusProvider } from "../../../hooks/useEventBus";
import { LegacyActionsProvider } from "../../../hooks/useHudLegacyActions";
import { ControlledCharacterProvider } from "../../../hooks/useControlledCharacter";
import { GameTimeProvider } from "../../../hooks/useGameTime";
import { SimulationStatusProvider } from "../../../hooks/useSimulationStatus";
import { EventsProvider } from "../../../hooks/useUnreadEvents";
import { HudUiProvider } from "../../../state/HudUiProvider";
import { InteractionUiProvider } from "../../../state/InteractionUiProvider";
import { ToastViewport } from "../../primitives";
import type { HudLegacyActions } from "../../../layout/hud-legacy-actions";
import type { SimulationEvent } from "../../../../types/api";

/** Minimal eventemitter standing in for Phaser.Events.EventEmitter. */
export class FakeBus {
  private m = new Map<string, Set<(...a: unknown[]) => void>>();
  on(e: string, f: (...a: unknown[]) => void) {
    if (!this.m.has(e)) this.m.set(e, new Set());
    this.m.get(e)!.add(f);
    return this;
  }
  off(e: string, f: (...a: unknown[]) => void) {
    this.m.get(e)?.delete(f);
    return this;
  }
  emit(e: string, ...a: unknown[]) {
    this.m.get(e)?.forEach((f) => f(...a));
    return true;
  }
  listenerCount(e: string) {
    return this.m.get(e)?.size ?? 0;
  }
}

export const noopLegacyActions: HudLegacyActions = {
  openWorldMap: () => {},
  openWorldLibrary: () => {},
  openQuestPanel: () => {},
  openTimeline: () => {},
  openGodMode: () => {},
  openSandboxChat: () => {},
  openDebugTools: () => {},
  openCharacterDetail: () => {},
  openShop: () => {},
};

export function setControlled(id: string | null) {
  (window as unknown as { __WX_CONTROL__?: { id: string } | null }).__WX_CONTROL__ =
    id ? { id } : null;
}

export interface RenderOpts {
  bus?: FakeBus;
  legacy?: HudLegacyActions;
  events?: SimulationEvent[];
}

export function renderHud(ui: ReactNode, opts: RenderOpts = {}) {
  const bus = opts.bus ?? new FakeBus();
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const result = render(
    <QueryClientProvider client={qc}>
      <EventBusProvider eventBus={bus as never}>
        <LegacyActionsProvider actions={opts.legacy ?? noopLegacyActions}>
          <ControlledCharacterProvider>
            <GameTimeProvider>
              <SimulationStatusProvider>
                <EventsProvider events={opts.events ?? []}>
                  <HudUiProvider>
                    <InteractionUiProvider>
                      <ToastViewport>{ui}</ToastViewport>
                    </InteractionUiProvider>
                  </HudUiProvider>
                </EventsProvider>
              </SimulationStatusProvider>
            </GameTimeProvider>
          </ControlledCharacterProvider>
        </LegacyActionsProvider>
      </EventBusProvider>
    </QueryClientProvider>,
  );
  return { bus, queryClient: qc, ...result };
}
