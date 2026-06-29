import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactNode } from "react";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CharacterInfo, SimulationEvent } from "../../../../types/api";
import { EventBusProvider } from "../../../hooks/useEventBus";
import { ControlledCharacterProvider } from "../../../hooks/useControlledCharacter";
import { InteractionUiProvider } from "../../../state/InteractionUiProvider";
import { InteractionPauseProvider } from "../../../state/InteractionPauseProvider";
import { DialogueInputProvider } from "../../../dialogue/dialogue-input";
import { DialogueSessionProvider } from "../../../dialogue/DialogueSessionProvider";
import { writeDialogueTextSpeed } from "../../../dialogue/dialogue-settings";
import { DialogueBox } from "../DialogueBox";

// WX-MOVE-REQ-007 / WX-MOVE-TEST-008 — the free-chat composer: send via Enter /
// button, disabled "thinking" state while the reply is in flight, clears + the
// reply turn streams into the box, and Shift+Enter is a newline (no send).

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

/** NPC opening turn (interactive chat). */
function opening(): SimulationEvent {
  return {
    id: "ev1", type: "dialogue", gameDay: 1, gameTick: 3, actorId: "a", targetId: "b", createdAt: "t",
    data: { conversationId: "c1", phase: "turn", turns: [{ speaker: "b", content: "客官里边请" }], turnIndexStart: 0, isFinal: false, participants: ["a", "b"] },
    tags: ["player_initiated"],
  } as unknown as SimulationEvent;
}

/** The say round-trip echoes [player, npc] back as a turn event at index 1. */
function reply(): SimulationEvent {
  return {
    id: "ev2", type: "dialogue", gameDay: 1, gameTick: 4, actorId: "a", targetId: "b", createdAt: "t",
    data: { conversationId: "c1", phase: "turn", turns: [{ speaker: "a", content: "你好啊" }, { speaker: "b", content: "今日天气不错" }], turnIndexStart: 1, isFinal: false, participants: ["a", "b"] },
    tags: ["player_initiated"],
  } as unknown as SimulationEvent;
}

function setup(bus: FakeBus) {
  (window as unknown as { __WX_CONTROL__?: unknown }).__WX_CONTROL__ = { id: "a" };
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
  return render(<DialogueBox />, { wrapper: wrap });
}

beforeEach(() => {
  getCharacters.mockClear();
  writeDialogueTextSpeed("instant"); // deterministic: full text immediately
});

function input() {
  return screen.getByTestId("dialogue-input") as HTMLTextAreaElement;
}

describe("DialogueComposer (free-chat)", () => {
  it("renders the composer for an interactive chat (not in the opening state)", async () => {
    const bus = new FakeBus();
    setup(bus);
    act(() => bus.emit("request_player_dialogue", { initiatorId: "a", targetId: "b" }));
    // Opening placeholder: no composer yet.
    expect(screen.queryByTestId("dialogue-composer")).not.toBeInTheDocument();
    // NPC opening line arrives → composer shows.
    act(() => bus.emit("dialogue", opening()));
    expect(screen.getByTestId("dialogue-composer")).toBeInTheDocument();
    expect(screen.getByTestId("dialogue-send")).toBeInTheDocument();
    expect(screen.getByTestId("dialogue-end")).toBeInTheDocument();
  });

  it("Enter sends → emits player_dialogue_say, disables input ('thinking'), then the reply clears + re-enables it", async () => {
    const bus = new FakeBus();
    const said: Array<{ message: string }> = [];
    bus.on("player_dialogue_say", (p) => said.push(p as { message: string }));
    setup(bus);
    act(() => bus.emit("dialogue", opening()));

    const el = input();
    fireEvent.change(el, { target: { value: "你好啊" } });
    fireEvent.keyDown(el, { key: "Enter" });

    expect(said).toEqual([{ conversationId: "c1", characterId: "a", message: "你好啊" }]);
    // While the reply is in flight the input is disabled + a "thinking" hint shows.
    expect(input().disabled).toBe(true);
    expect(screen.getByTestId("dialogue-thinking")).toBeInTheDocument();

    // The reply turn streams in → input clears + re-enables, latest NPC line shown.
    act(() => bus.emit("dialogue", reply()));
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(input().value).toBe("");
    expect(screen.getByTestId("dialogue-text").textContent).toContain("今日天气不错");
  });

  it("Shift+Enter does not send (newline); the send button is disabled while empty", async () => {
    const bus = new FakeBus();
    const said: unknown[] = [];
    bus.on("player_dialogue_say", (p) => said.push(p));
    setup(bus);
    act(() => bus.emit("dialogue", opening()));

    // Empty → send disabled.
    expect((screen.getByTestId("dialogue-send") as HTMLButtonElement).disabled).toBe(true);

    const el = input();
    fireEvent.change(el, { target: { value: "第一行" } });
    fireEvent.keyDown(el, { key: "Enter", shiftKey: true });
    expect(said).toEqual([]); // newline, not a send
    expect((screen.getByTestId("dialogue-send") as HTMLButtonElement).disabled).toBe(false);
  });

  it("blank input is ignored (no send)", async () => {
    const bus = new FakeBus();
    const said: unknown[] = [];
    bus.on("player_dialogue_say", (p) => said.push(p));
    setup(bus);
    act(() => bus.emit("dialogue", opening()));

    const el = input();
    fireEvent.change(el, { target: { value: "   " } });
    fireEvent.keyDown(el, { key: "Enter" });
    expect(said).toEqual([]);
  });
});
