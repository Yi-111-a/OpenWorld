import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, screen, waitFor, fireEvent } from "@testing-library/react";
import type { CharacterInfo } from "../../../types/api";
import { renderArb, FakeBus, setControlled, setMultiMap } from "./_arb-helpers";
import { useInteractionController } from "../InteractionController";
import { useCharactersList } from "../../queries/character-queries";
import {
  useInteractionUiState,
  useInteractionUiActions,
} from "../../state/InteractionUiProvider";

const HERO: CharacterInfo = {
  id: "hero", name: "Hero", role: "knight", nickname: "", location: "sq",
  mapId: null, x: 0, y: 0, emotion: "neutral", currentAction: null,
};
function npc(x: number): CharacterInfo {
  return { id: "npc", name: "Merchant", role: "vendor", nickname: "", location: "sq", mapId: null, x, y: 0, emotion: "neutral", currentAction: null };
}

const getCharacters = vi.fn<() => Promise<CharacterInfo[]>>();
vi.mock("../../services/api-client", () => ({
  apiClient: { getCharacters: () => getCharacters() },
}));

function Harness() {
  const { requestInteraction, pending } = useInteractionController();
  const { mode, selectedCharacterId } = useInteractionUiState();
  const { selectCharacter } = useInteractionUiActions();
  const { data = [] } = useCharactersList();
  return (
    <div>
      <button data-testid="go" onClick={requestInteraction}>go</button>
      <button data-testid="sel-npc" onClick={() => selectCharacter("npc")}>sel</button>
      <div data-testid="count">{data.length}</div>
      <div data-testid="pending">{String(pending)}</div>
      <div data-testid="mode">{mode}</div>
      <div data-testid="sel">{selectedCharacterId ?? "none"}</div>
    </div>
  );
}

async function renderReady(bus: FakeBus) {
  const r = renderArb(<Harness />, { bus, withController: true });
  await waitFor(() => expect(screen.getByTestId("count").textContent).toBe("2"));
  return r;
}

describe("InteractionController F-flow", () => {
  beforeEach(() => {
    getCharacters.mockReset();
    setMultiMap(false);
  });

  it("F with no selection picks the nearest NPC and emits request_player_dialogue once", async () => {
    getCharacters.mockResolvedValue([HERO, npc(10)]);
    setControlled("hero", 0, 0);
    const bus = new FakeBus();
    const requests: unknown[] = [];
    bus.on("request_player_dialogue", (p) => requests.push(p));
    await renderReady(bus);

    fireEvent.click(screen.getByTestId("go"));
    expect(requests).toEqual([{ initiatorId: "hero", targetId: "npc" }]);
    expect(screen.getByTestId("pending").textContent).toBe("true");
    expect(screen.getByTestId("sel").textContent).toBe("npc"); // select-then-interact

    // Success result clears the lock. With the redesigned DialogueBox enabled
    // (default), the DialogueSessionProvider owns the dialogue mode — the
    // controller no longer flips it here, so the selection is retained.
    act(() => bus.emit("player_dialogue_result", { ok: true, targetId: "npc" }));
    expect(screen.getByTestId("pending").textContent).toBe("false");
    expect(screen.getByTestId("mode").textContent).toBe("character_selected");
  });

  it("the request lock prevents a second send while pending", async () => {
    getCharacters.mockResolvedValue([HERO, npc(10)]);
    setControlled("hero", 0, 0);
    const bus = new FakeBus();
    const requests: unknown[] = [];
    bus.on("request_player_dialogue", (p) => requests.push(p));
    await renderReady(bus);

    fireEvent.click(screen.getByTestId("go"));
    fireEvent.click(screen.getByTestId("go")); // repeat while pending
    expect(requests).toHaveLength(1);
  });

  it("a too-far target shows an error and sends nothing", async () => {
    getCharacters.mockResolvedValue([HERO, npc(9999)]);
    setControlled("hero", 0, 0);
    const bus = new FakeBus();
    const requests: unknown[] = [];
    bus.on("request_player_dialogue", (p) => requests.push(p));
    await renderReady(bus);

    fireEvent.click(screen.getByTestId("sel-npc")); // explicitly select the far NPC
    fireEvent.click(screen.getByTestId("go"));
    expect(requests).toHaveLength(0);
    expect(await screen.findByText("ui.interaction.tooFar")).toBeInTheDocument();
  });

  it("no controlled character → error, no send", async () => {
    getCharacters.mockResolvedValue([HERO, npc(10)]);
    setControlled(null);
    const bus = new FakeBus();
    const requests: unknown[] = [];
    bus.on("request_player_dialogue", (p) => requests.push(p));
    await renderReady(bus);

    fireEvent.click(screen.getByTestId("go"));
    expect(requests).toHaveLength(0);
    expect(await screen.findByText("ui.interaction.noControlledCharacter")).toBeInTheDocument();
  });

  it("uses a valid nearby selection directly", async () => {
    getCharacters.mockResolvedValue([HERO, npc(20)]); // selected NPC is in range
    setControlled("hero", 0, 0);
    const bus = new FakeBus();
    const requests: unknown[] = [];
    bus.on("request_player_dialogue", (p) => requests.push(p));
    await renderReady(bus);

    fireEvent.click(screen.getByTestId("sel-npc"));
    fireEvent.click(screen.getByTestId("go"));
    expect(requests).toEqual([{ initiatorId: "hero", targetId: "npc" }]);
    // The player gets immediate "starting a conversation…" feedback while the
    // server generates the line.
    expect(await screen.findByText("ui.interaction.startingDialogue")).toBeInTheDocument();
  });

  it("falls back to the nearest NPC when the selection is out of range", async () => {
    // "npc" is the selected one but far; "near" is actually nearby → F talks to it.
    const near: CharacterInfo = { id: "near", name: "Near", role: "", nickname: "", location: "sq", mapId: null, x: 12, y: 0, emotion: "neutral", currentAction: null };
    getCharacters.mockResolvedValue([HERO, npc(9999), near]);
    setControlled("hero", 0, 0);
    const bus = new FakeBus();
    const requests: unknown[] = [];
    bus.on("request_player_dialogue", (p) => requests.push(p));
    renderArb(<Harness />, { bus, withController: true });
    await waitFor(() => expect(screen.getByTestId("count").textContent).toBe("3"));

    fireEvent.click(screen.getByTestId("sel-npc")); // select the FAR npc
    fireEvent.click(screen.getByTestId("go"));
    expect(requests).toEqual([{ initiatorId: "hero", targetId: "near" }]);
    expect(screen.getByTestId("sel").textContent).toBe("near"); // re-selected the nearby one
  });

  it("a failure result clears the lock and surfaces an error", async () => {
    getCharacters.mockResolvedValue([HERO, npc(10)]);
    setControlled("hero", 0, 0);
    const bus = new FakeBus();
    await renderReady(bus);

    fireEvent.click(screen.getByTestId("go"));
    expect(screen.getByTestId("pending").textContent).toBe("true");
    act(() => bus.emit("player_dialogue_result", { ok: false, targetId: "npc", error: "boom" }));
    expect(screen.getByTestId("pending").textContent).toBe("false");
    expect(await screen.findByText("ui.interaction.dialogueFailed")).toBeInTheDocument();
  });
});
