import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { StrictMode } from "react";
import { act, screen } from "@testing-library/react";
import { renderArb, FakeBus, setControlled } from "./_arb-helpers";
import { useInteractionBusBridge } from "../../hooks/useInteractionBusBridge";
import { useGameShortcuts } from "../useGameShortcuts";
import { useInteractionUiState } from "../../state/InteractionUiProvider";

function Harness({ onInteract }: { onInteract: () => void }) {
  useInteractionBusBridge();
  useGameShortcuts({ onInteract });
  const { selectedCharacterId, mode } = useInteractionUiState();
  return <div data-testid="state">{`${mode}:${selectedCharacterId ?? "none"}`}</div>;
}

function state() {
  return screen.getByTestId("state").textContent;
}

function keydown(target: EventTarget, key: string) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

describe("interaction bus bridge", () => {
  beforeEach(() => setControlled(null));

  it("character_clicked selects via a SINGLE subscription", () => {
    const bus = new FakeBus();
    renderArb(<Harness onInteract={() => {}} />, { bus });
    expect(bus.listenerCount("character_clicked")).toBe(1);
    act(() => bus.emit("character_clicked", "npc7"));
    expect(state()).toBe("character_selected:npc7");
  });

  it("map_changed clears the selection", () => {
    const bus = new FakeBus();
    renderArb(<Harness onInteract={() => {}} />, { bus });
    act(() => bus.emit("character_clicked", "npc7"));
    act(() => bus.emit("map_changed", { mapId: "m2" }));
    expect(state()).toBe("exploring:none");
  });

  it("keeps a single subscription under StrictMode", () => {
    const bus = new FakeBus();
    renderArb(
      <StrictMode>
        <Harness onInteract={() => {}} />
      </StrictMode>,
      { bus },
    );
    expect(bus.listenerCount("character_clicked")).toBe(1);
    expect(bus.listenerCount("map_changed")).toBe(1);
  });
});

describe("useGameShortcuts arbitration", () => {
  let windowSpy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    setControlled(null);
    windowSpy = vi.fn();
    window.addEventListener("keydown", windowSpy as unknown as EventListener); // bubble-phase "Phaser" stand-in
  });
  afterEach(() => {
    window.removeEventListener("keydown", windowSpy as unknown as EventListener);
  });

  it("Escape clears a selection", () => {
    const bus = new FakeBus();
    renderArb(<Harness onInteract={() => {}} />, { bus });
    act(() => bus.emit("character_clicked", "npc7"));
    keydown(document.body, "Escape");
    expect(state()).toBe("exploring:none");
  });

  it("Escape while exploring is withheld from Phaser (no release)", () => {
    renderArb(<Harness onInteract={() => {}} />);
    keydown(document.body, "Escape");
    expect(windowSpy).not.toHaveBeenCalled(); // blocked before reaching Phaser
  });

  it("WASD typed in a text field never reaches Phaser", () => {
    renderArb(<Harness onInteract={() => {}} />);
    const input = document.createElement("input");
    document.body.appendChild(input);
    keydown(input, "w");
    expect(windowSpy).not.toHaveBeenCalled();
    input.remove();
  });

  it("WASD on the canvas DOES reach Phaser (not blocked)", () => {
    renderArb(<Harness onInteract={() => {}} />);
    const canvas = document.createElement("canvas");
    document.body.appendChild(canvas);
    keydown(canvas, "w");
    expect(windowSpy).toHaveBeenCalled();
    canvas.remove();
  });

  it("Q opens the redesigned quest journal and is NOT withheld from Phaser", () => {
    renderArb(<Harness onInteract={() => {}} />);
    keydown(document.body, "q");
    // Phase 6: Q enters the quest_journal interaction mode (not the legacy panel).
    expect(state()).toBe("quest_journal:none");
    expect(windowSpy).toHaveBeenCalled(); // gameplay key path is not blocked
  });

  it("F triggers the interaction handler when a character is selected", () => {
    const onInteract = vi.fn();
    const bus = new FakeBus();
    renderArb(<Harness onInteract={onInteract} />, { bus });
    act(() => bus.emit("character_clicked", "npc7"));
    keydown(document.body, "f");
    expect(onInteract).toHaveBeenCalledTimes(1);
  });
});

describe("blank canvas click clears selection (with current-frame protection)", () => {
  beforeEach(() => {
    setControlled(null);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function canvasPointerDown() {
    const canvas = document.createElement("canvas");
    document.body.appendChild(canvas);
    act(() => {
      canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    });
    return canvas;
  }

  it("clears a selection after a later blank canvas click", () => {
    const bus = new FakeBus();
    renderArb(<Harness onInteract={() => {}} />, { bus });
    act(() => bus.emit("character_clicked", "npc7"));
    expect(state()).toBe("character_selected:npc7");

    act(() => vi.advanceTimersByTime(1000)); // time passes since selection
    const canvas = canvasPointerDown();
    act(() => vi.advanceTimersByTime(200));
    expect(state()).toBe("exploring:none");
    canvas.remove();
  });

  it("does NOT clear when the click itself selected a character", () => {
    const bus = new FakeBus();
    renderArb(<Harness onInteract={() => {}} />, { bus });
    act(() => vi.advanceTimersByTime(1000));
    const canvas = canvasPointerDown();
    act(() => bus.emit("character_clicked", "npc7")); // sprite click → selection lands
    act(() => vi.advanceTimersByTime(200));
    expect(state()).toBe("character_selected:npc7");
    canvas.remove();
  });
});
