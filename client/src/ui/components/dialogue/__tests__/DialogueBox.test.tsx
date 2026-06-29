import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactNode } from "react";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CharacterInfo, SimulationEvent } from "../../../../types/api";
import { EventBusProvider } from "../../../hooks/useEventBus";
import { ControlledCharacterProvider } from "../../../hooks/useControlledCharacter";
import { InteractionUiProvider, useInteractionUiState } from "../../../state/InteractionUiProvider";
import { InteractionPauseProvider } from "../../../state/InteractionPauseProvider";
import { useCharactersList } from "../../../queries/character-queries";
import { DialogueInputProvider } from "../../../dialogue/dialogue-input";
import { DialogueSessionProvider } from "../../../dialogue/DialogueSessionProvider";
import { writeDialogueTextSpeed } from "../../../dialogue/dialogue-settings";
import { DialogueBox } from "../DialogueBox";

const CHARS: CharacterInfo[] = [
  { id: "a", name: "Alice", role: "knight", nickname: "", location: "sq", emotion: "neutral", currentAction: null },
  { id: "b", name: "Bob", role: "vendor", nickname: "", location: "sq", emotion: "neutral", currentAction: null },
];
const getCharacters = vi.fn(async () => CHARS);
vi.mock("../../../services/api-client", () => ({ apiClient: { getCharacters: () => getCharacters() } }));

class FakeBus {
  private m = new Map<string, Set<(...a: unknown[]) => void>>();
  on(e: string, f: (...a: unknown[]) => void) { (this.m.get(e) ?? this.m.set(e, new Set()).get(e)!).add(f); return this; }
  off(e: string, f: (...a: unknown[]) => void) { this.m.get(e)?.delete(f); return this; }
  emit(e: string, ...a: unknown[]) { this.m.get(e)?.forEach((f) => f(...a)); return true; }
}

function dlg(opts: { turns?: { speaker: string; content: string }[]; participants?: string[]; ambient?: boolean }): SimulationEvent {
  return {
    id: "ev_" + Math.random(), type: "dialogue", gameDay: 1, gameTick: 3,
    actorId: "a", targetId: "b", createdAt: "t",
    data: { conversationId: "c1", phase: "complete", turns: opts.turns ?? [{ speaker: "a", content: "Hi" }, { speaker: "b", content: "Yo" }], turnIndexStart: 0, isFinal: true, participants: opts.participants ?? ["a", "b"] },
    ...(opts.ambient ? {} : { tags: ["player_initiated"] }),
  } as unknown as SimulationEvent;
}

function Probe() {
  const { mode } = useInteractionUiState();
  const { data = [] } = useCharactersList();
  return <div><span data-testid="mode">{mode}</span><span data-testid="count">{data.length}</span></div>;
}

function setup(bus: FakeBus) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrap = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <EventBusProvider eventBus={bus as never}>
        <ControlledCharacterProvider>
          <InteractionUiProvider>
            <InteractionPauseProvider>
              <DialogueInputProvider>
                <DialogueSessionProvider>{children}</DialogueSessionProvider>
              </DialogueInputProvider>
            </InteractionPauseProvider>
          </InteractionUiProvider>
        </ControlledCharacterProvider>
      </EventBusProvider>
    </QueryClientProvider>
  );
  return render(<><DialogueBox /><Probe /></>, { wrapper: wrap });
}

async function ready() {
  await waitFor(() => expect(screen.getByTestId("count").textContent).toBe("2"));
}

beforeEach(() => {
  getCharacters.mockClear();
  writeDialogueTextSpeed("instant"); // deterministic: full text immediately
});

describe("DialogueBox", () => {
  it("renders nothing until a player dialogue opens", async () => {
    setup(new FakeBus());
    await ready();
    expect(screen.queryByTestId("dialogue-box")).not.toBeInTheDocument();
  });

  it("opens an interactive chat showing the latest line + composer (no auto-close)", async () => {
    const bus = new FakeBus();
    setup(bus);
    await ready();

    act(() => bus.emit("dialogue", dlg({})));
    expect(screen.getByTestId("dialogue-box")).toBeInTheDocument();
    // A player_active session is an interactive chat: it shows the LATEST line
    // (Bob: "Yo") + the composer input, and does not auto-advance/auto-close.
    expect(screen.getByTestId("dialogue-name").textContent).toContain("Bob");
    expect(screen.getByTestId("dialogue-text").textContent).toContain("Yo");
    expect(screen.getByTestId("dialogue-composer")).toBeInTheDocument();
    expect(screen.getByTestId("dialogue-input")).toBeInTheDocument();
    expect(screen.queryByTestId("dialogue-close")).not.toBeInTheDocument();
    expect(screen.getByTestId("mode").textContent).toBe("legacy_dialogue");
  });

  it("the composer's end button ends the dialogue", async () => {
    const bus = new FakeBus();
    const ended: unknown[] = [];
    bus.on("player_dialogue_end", (p) => ended.push(p));
    setup(bus);
    await ready();
    act(() => bus.emit("dialogue", dlg({})));
    act(() => fireEvent.click(screen.getByTestId("dialogue-end")));
    expect(ended).toEqual([{ conversationId: "c1" }]);
    expect(screen.queryByTestId("dialogue-box")).not.toBeInTheDocument();
  });

  it("does not open for ambient NPC dialogue", async () => {
    const bus = new FakeBus();
    setup(bus);
    await ready();
    act(() => bus.emit("dialogue", dlg({ participants: ["b", "a"], ambient: true })));
    expect(screen.queryByTestId("dialogue-box")).not.toBeInTheDocument();
  });

  it("an interactive chat has no options row and no web-style X close", async () => {
    const bus = new FakeBus();
    setup(bus);
    await ready();
    act(() => bus.emit("dialogue", dlg({})));
    expect(screen.getByTestId("dialogue-box")).toBeInTheDocument();
    // No options → the options list is entirely absent from the DOM.
    expect(screen.queryByTestId("dialogue-options")).not.toBeInTheDocument();
    // The end affordance is the composer's text button — never a "×" glyph.
    const end = screen.getByTestId("dialogue-end");
    expect(end.tagName).toBe("BUTTON");
    expect(end.textContent ?? "").not.toContain("×");
    expect(screen.getByTestId("dialogue-box").textContent ?? "").not.toContain("×");
  });

  it("backdrop blocks the map (pointer-events auto) while the box is open", async () => {
    const bus = new FakeBus();
    const { container } = setup(bus);
    await ready();
    act(() => bus.emit("dialogue", dlg({})));
    const backdrop = container.querySelector(".wx-dlg-backdrop") as HTMLElement;
    expect(backdrop).toBeTruthy();
    expect(backdrop.style.pointerEvents === "none").toBe(false);
  });
});
