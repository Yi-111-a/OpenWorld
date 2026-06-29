/* Shared test harness for interaction arbitration (not a test file). */
import type { ReactNode } from "react";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { EventBusProvider } from "../../hooks/useEventBus";
import { LegacyActionsProvider } from "../../hooks/useHudLegacyActions";
import { ControlledCharacterProvider } from "../../hooks/useControlledCharacter";
import { HudUiProvider } from "../../state/HudUiProvider";
import { InteractionUiProvider } from "../../state/InteractionUiProvider";
import { InteractionControllerProvider } from "../InteractionController";
import { ToastViewport } from "../../components/primitives";
import type { HudLegacyActions } from "../../layout/hud-legacy-actions";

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

export function setControlled(id: string | null, x = 0, y = 0) {
  (window as unknown as { __WX_CONTROL__?: { id: string; x?: number; y?: number } | null }).__WX_CONTROL__ =
    id ? { id, x, y } : null;
}

export function setMultiMap(multiMap: boolean) {
  (window as unknown as { __WX_MAP__?: { multiMap: boolean } }).__WX_MAP__ = { multiMap };
}

export interface RenderArbOpts {
  bus?: FakeBus;
  legacy?: Partial<HudLegacyActions>;
  withController?: boolean;
}

export function renderArb(ui: ReactNode, opts: RenderArbOpts = {}) {
  const bus = opts.bus ?? new FakeBus();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const legacy = { ...noopLegacyActions, ...opts.legacy };

  const inner = opts.withController ? (
    <InteractionControllerProvider>{ui}</InteractionControllerProvider>
  ) : (
    ui
  );

  const result = render(
    <QueryClientProvider client={qc}>
      <EventBusProvider eventBus={bus as never}>
        <LegacyActionsProvider actions={legacy}>
          <ControlledCharacterProvider>
            <HudUiProvider>
              <InteractionUiProvider>
                <ToastViewport>{inner}</ToastViewport>
              </InteractionUiProvider>
            </HudUiProvider>
          </ControlledCharacterProvider>
        </LegacyActionsProvider>
      </EventBusProvider>
    </QueryClientProvider>,
  );
  return { bus, queryClient: qc, ...result };
}
