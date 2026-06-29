import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ReactNode } from "react";
import { act, render, screen, waitFor, waitForElementToBeRemoved } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CharacterInfo, SimulationEvent } from "../../../../types/api";
import { EventBusProvider } from "../../../hooks/useEventBus";
import { LegacyActionsProvider } from "../../../hooks/useHudLegacyActions";
import { ControlledCharacterProvider } from "../../../hooks/useControlledCharacter";
import { InteractionUiProvider } from "../../../state/InteractionUiProvider";
import { InteractionPauseProvider } from "../../../state/InteractionPauseProvider";
import { HudUiProvider } from "../../../state/HudUiProvider";
import { useCharactersList } from "../../../queries/character-queries";
import { DialogueInputProvider } from "../../../dialogue/dialogue-input";
import { DialogueSessionProvider } from "../../../dialogue/DialogueSessionProvider";
import { writeDialogueTextSpeed } from "../../../dialogue/dialogue-settings";
import { useGameShortcuts } from "../../../input/useGameShortcuts";
import { ToastViewport } from "../../primitives";
import type { HudLegacyActions } from "../../../layout/hud-legacy-actions";
import { DialogueBox } from "../DialogueBox";

const CHARS: CharacterInfo[] = [
  { id: "a", name: "Alice", role: "knight", nickname: "", location: "sq", emotion: "neutral", currentAction: null },
  { id: "b", name: "Bob", role: "vendor", nickname: "", location: "sq", emotion: "neutral", currentAction: null },
];
const getCharacters = vi.fn(async () => CHARS);
vi.mock("../../../services/api-client", () => ({ apiClient: { getCharacters: () => getCharacters() } }));

const noopLegacy: HudLegacyActions = {
  openWorldMap: () => {}, openWorldLibrary: () => {}, openQuestPanel: () => {}, openTimeline: () => {}, openGodMode: () => {},
  openSandboxChat: () => {}, openDebugTools: () => {}, openCharacterDetail: () => {}, openShop: () => {},
};

class FakeBus {
  private m = new Map<string, Set<(...a: unknown[]) => void>>();
  on(e: string, f: (...a: unknown[]) => void) { (this.m.get(e) ?? this.m.set(e, new Set()).get(e)!).add(f); return this; }
  off(e: string, f: (...a: unknown[]) => void) { this.m.get(e)?.delete(f); return this; }
  emit(e: string, ...a: unknown[]) { this.m.get(e)?.forEach((f) => f(...a)); return true; }
}

function dlg(): SimulationEvent {
  return {
    id: "ev1", type: "dialogue", gameDay: 1, gameTick: 3, actorId: "a", targetId: "b", createdAt: "t",
    data: { conversationId: "c1", phase: "complete", turns: [{ speaker: "a", content: "Hi" }, { speaker: "b", content: "Yo" }], turnIndexStart: 0, isFinal: true, participants: ["a", "b"] },
    tags: ["player_initiated"],
  } as unknown as SimulationEvent;
}

const onInteract = vi.fn();
function ArbiterHarness() {
  useGameShortcuts({ onInteract });
  const { data = [] } = useCharactersList();
  return <span data-testid="count">{data.length}</span>;
}

function setup(bus: FakeBus) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrap = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <EventBusProvider eventBus={bus as never}>
        <LegacyActionsProvider actions={noopLegacy}>
          <ControlledCharacterProvider>
            <HudUiProvider>
              <InteractionUiProvider>
                <InteractionPauseProvider>
                  <ToastViewport>
                    <DialogueInputProvider>
                      <DialogueSessionProvider>{children}</DialogueSessionProvider>
                    </DialogueInputProvider>
                  </ToastViewport>
                </InteractionPauseProvider>
              </InteractionUiProvider>
            </HudUiProvider>
          </ControlledCharacterProvider>
        </LegacyActionsProvider>
      </EventBusProvider>
    </QueryClientProvider>
  );
  return render(<><DialogueBox /><ArbiterHarness /></>, { wrapper: wrap });
}

function keydown(key: string) {
  act(() => {
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

let phaserSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  getCharacters.mockClear();
  onInteract.mockClear();
  writeDialogueTextSpeed("instant");
  phaserSpy = vi.fn();
  window.addEventListener("keydown", phaserSpy as unknown as EventListener); // Phaser stand-in
});
afterEach(() => {
  window.removeEventListener("keydown", phaserSpy as unknown as EventListener);
});

describe("dialogue input arbitration (one arbiter)", () => {
  it("blocks WASD and F from Phaser, advances on Enter, closes on Esc", async () => {
    const bus = new FakeBus();
    setup(bus);
    await waitFor(() => expect(screen.getByTestId("count").textContent).toBe("2"));
    act(() => bus.emit("dialogue", dlg()));
    expect(screen.getByTestId("dialogue-box")).toBeInTheDocument();

    // WASD withheld from Phaser.
    keydown("w");
    expect(phaserSpy).not.toHaveBeenCalled();

    // F does not start a new interaction nor reach Phaser.
    keydown("f");
    expect(onInteract).not.toHaveBeenCalled();
    expect(phaserSpy).not.toHaveBeenCalled();

    // Enter advances to the next turn.
    keydown("Enter");
    expect(screen.getByTestId("dialogue-text").textContent).toContain("Yo");

    // Esc closes the dialogue (does not release possession — no control_release).
    keydown("Escape");
    await waitForElementToBeRemoved(() => screen.queryByTestId("dialogue-box"));
  });
});
