import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactNode } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CharacterInfo, SimulationEvent, QuestInfo } from "../../../types/api";
import { EventBusProvider } from "../../hooks/useEventBus";
import { ControlledCharacterProvider } from "../../hooks/useControlledCharacter";
import { InteractionUiProvider } from "../../state/InteractionUiProvider";
import { InteractionPauseProvider } from "../../state/InteractionPauseProvider";
import { DialogueSessionProvider, useDialogueSession } from "../DialogueSessionProvider";
import { DialogueEnrichment } from "../DialogueEnrichment";

const CHARS: CharacterInfo[] = [
  { id: "a", name: "Ann", role: "player", nickname: "", location: "sq", emotion: "neutral", currentAction: null },
  { id: "b", name: "Bo", role: "vendor", nickname: "", location: "sq", emotion: "neutral", currentAction: null },
];
const VENDOR = { npcId: "b", occupation: "茶商", goods: [{ goodId: "g1", name: "茶", kind: "consumable", unitPrice: 10, qty: 5 }], buyerGold: 50, reputation: null };

const getCharacters = vi.fn(async () => CHARS);
const getVendor = vi.fn(async () => VENDOR);
const getQuests = vi.fn(
  async (id: string): Promise<{ characterId: string; quests: QuestInfo[] }> => ({
    characterId: id,
    quests: [],
  }),
);
const getInventory = vi.fn(async (id: string) => ({
  characterId: id,
  gold: 0,
  slots: 12,
  items: [],
}));
vi.mock("../../services/api-client", () => ({
  apiClient: {
    getCharacters: (...a: unknown[]) => getCharacters(...(a as [])),
    getVendor: (...a: unknown[]) => getVendor(...(a as [])),
    getQuests: (...a: unknown[]) => getQuests(...(a as [string])),
    getInventory: (...a: unknown[]) => getInventory(...(a as [string])),
  },
}));

class FakeBus {
  private m = new Map<string, Set<(...a: unknown[]) => void>>();
  on(e: string, f: (...a: unknown[]) => void) { (this.m.get(e) ?? this.m.set(e, new Set()).get(e)!).add(f); return this; }
  off(e: string, f: (...a: unknown[]) => void) { this.m.get(e)?.delete(f); return this; }
  emit(e: string, ...a: unknown[]) { this.m.get(e)?.forEach((f) => f(...a)); return true; }
}

function dlg(): SimulationEvent {
  return {
    id: "ev1", type: "dialogue", gameDay: 1, gameTick: 3, actorId: "a", targetId: "b", createdAt: "t",
    data: { conversationId: "c1", phase: "complete", turns: [{ speaker: "a", content: "Hi" }], turnIndexStart: 0, isFinal: true, participants: ["a", "b"] },
    tags: ["player_initiated"],
  } as unknown as SimulationEvent;
}

function Probe() {
  const { session } = useDialogueSession();
  return <div data-testid="opts">{(session?.options ?? []).map((o) => o.id).join(",")}</div>;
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
              <DialogueSessionProvider>{children}</DialogueSessionProvider>
            </InteractionPauseProvider>
          </InteractionUiProvider>
        </ControlledCharacterProvider>
      </EventBusProvider>
    </QueryClientProvider>
  );
  return render(<><Probe /><DialogueEnrichment /></>, { wrapper: wrap });
}

beforeEach(() => {
  getCharacters.mockClear();
  getVendor.mockReset();
  getVendor.mockResolvedValue(VENDOR);
  getQuests.mockReset();
  getQuests.mockImplementation(async (id) => ({ characterId: id, quests: [] }));
  getInventory.mockReset();
  getInventory.mockImplementation(async (id) => ({
    characterId: id,
    gold: 0,
    slots: 12,
    items: [],
  }));
});

describe("DialogueEnrichment", () => {
  it("adds a 'view goods' option once when the NPC is a confirmed vendor", async () => {
    const bus = new FakeBus();
    setup(bus);
    act(() => bus.emit("dialogue", dlg()));
    await waitFor(() => expect(screen.getByTestId("opts").textContent).toBe("open_shop,leave"));
    // The vendor read fired for the NPC, keyed on the buyer — once.
    expect(getVendor).toHaveBeenCalledWith("b", "a");
  });

  it("shows NO shop option for a non-vendor NPC (404 / error)", async () => {
    getVendor.mockReset();
    getVendor.mockRejectedValue(new Error("no vendor: b"));
    const bus = new FakeBus();
    setup(bus);
    act(() => bus.emit("dialogue", dlg()));
    await waitFor(() => expect(getVendor).toHaveBeenCalled());
    // Give any pending state a tick; options must stay empty.
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.getByTestId("opts").textContent).toBe("");
  });

  it("emits accept_quest option for a non-vendor NPC who has an offered quest", async () => {
    getVendor.mockReset();
    getVendor.mockRejectedValue(new Error("no vendor: b"));
    getQuests.mockReset();
    getQuests.mockResolvedValue({
      characterId: "a",
      quests: [
        {
          id: "qx",
          giverId: "b",
          type: "fetch",
          itemName: "茶饼",
          title: "送一份茶饼",
          description: "Bo wants tea.",
          rewardGold: 5,
          status: "offered",
        },
      ],
    });
    const bus = new FakeBus();
    setup(bus);
    act(() => bus.emit("dialogue", dlg()));
    await waitFor(() =>
      expect(screen.getByTestId("opts").textContent).toBe("accept_quest_qx,leave"),
    );
  });

  it("merges shop and quest options when the NPC is both a vendor AND has a quest", async () => {
    getQuests.mockReset();
    getQuests.mockResolvedValue({
      characterId: "a",
      quests: [
        {
          id: "qy",
          giverId: "b",
          type: "talk",
          title: "捎话",
          description: "Talk to Bo.",
          rewardGold: 3,
          status: "offered",
        },
      ],
    });
    const bus = new FakeBus();
    setup(bus);
    act(() => bus.emit("dialogue", dlg()));
    await waitFor(() =>
      expect(screen.getByTestId("opts").textContent).toBe(
        "open_shop,accept_quest_qy,leave",
      ),
    );
  });

});
