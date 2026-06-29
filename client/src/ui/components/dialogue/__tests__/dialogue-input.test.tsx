import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ReactNode } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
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

// WX-MOVE-REQ-007 / WX-MOVE-TEST-008 — free-chat arbitration through the ONE
// keyboard arbiter: WASD/F withheld from Phaser, two-stage Esc (focused input
// blurs first, then ends), Enter (unfocused) does not advance an interactive
// chat. A player_active session is now an interactive chat (composer + latest
// line), not a stepped VN box.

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

/** An NPC-opens turn event (interactive player chat, not final). */
function opening(): SimulationEvent {
  return {
    id: "ev1", type: "dialogue", gameDay: 1, gameTick: 3, actorId: "a", targetId: "b", createdAt: "t",
    data: { conversationId: "c1", phase: "turn", turns: [{ speaker: "b", content: "客官里边请" }], turnIndexStart: 0, isFinal: false, participants: ["a", "b"] },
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
  (window as unknown as { __WX_CONTROL__?: unknown }).__WX_CONTROL__ = { id: "a" };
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

function keydown(key: string, target: EventTarget = document.body) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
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

describe("free-chat dialogue arbitration (one arbiter)", () => {
  it("withholds WASD + F from Phaser; Enter does not advance an interactive chat", async () => {
    const bus = new FakeBus();
    setup(bus);
    await waitFor(() => expect(screen.getByTestId("count").textContent).toBe("2"));
    act(() => bus.emit("dialogue", opening()));
    expect(screen.getByTestId("dialogue-box")).toBeInTheDocument();
    // The box shows the NPC's latest line.
    expect(screen.getByTestId("dialogue-text").textContent).toContain("客官里边请");

    // WASD is withheld from Phaser (target body = browse mode, not the input).
    keydown("w");
    expect(phaserSpy).not.toHaveBeenCalled();

    // F neither starts a new interaction nor reaches Phaser.
    keydown("f");
    expect(onInteract).not.toHaveBeenCalled();
    expect(phaserSpy).not.toHaveBeenCalled();

    // Enter in browse mode does NOT close/advance the chat (composer drives it).
    keydown("Enter");
    expect(screen.getByTestId("dialogue-box")).toBeInTheDocument();
  });

  it("two-stage Esc: focused input blurs first, a second (browse) Esc ends the chat", async () => {
    const bus = new FakeBus();
    const ended: unknown[] = [];
    bus.on("player_dialogue_end", (p) => ended.push(p));
    setup(bus);
    await waitFor(() => expect(screen.getByTestId("count").textContent).toBe("2"));
    act(() => bus.emit("dialogue", opening()));

    const input = screen.getByTestId("dialogue-input") as HTMLTextAreaElement;
    // The composer auto-focuses; first Esc (on the focused input) just blurs.
    expect(document.activeElement).toBe(input);
    keydown("Escape", input);
    expect(document.activeElement).not.toBe(input);
    expect(screen.getByTestId("dialogue-box")).toBeInTheDocument(); // not ended yet
    expect(ended).toEqual([]);

    // Second Esc in browse mode ends the conversation (immediate close).
    keydown("Escape");
    expect(ended).toEqual([{ conversationId: "c1" }]);
    expect(screen.queryByTestId("dialogue-box")).not.toBeInTheDocument();
  });
});
