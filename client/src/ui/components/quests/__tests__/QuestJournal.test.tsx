import { describe, it, expect, vi, beforeEach } from "vitest";
import { useEffect } from "react";
import type { ReactNode } from "react";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { QuestInfo } from "../../../../types/api";
import { EventBusProvider } from "../../../hooks/useEventBus";
import { ControlledCharacterProvider } from "../../../hooks/useControlledCharacter";
import {
  InteractionUiProvider,
  useInteractionUiState,
  useInteractionUiActions,
} from "../../../state/InteractionUiProvider";
import { InteractionPauseProvider } from "../../../state/InteractionPauseProvider";
import { ToastViewport } from "../../primitives";
import { __resetQuestTrackingForTests } from "../../../quests";
import { QuestJournal } from "../QuestJournal";

const QUESTS: QuestInfo[] = [
  { id: "q_fetch", giverId: "g", type: "fetch", itemName: "茶饼", title: "采办茶饼", description: "买茶饼", rewardGold: 8, status: "accepted" },
  { id: "q_talk", giverId: "g", type: "talk", targetId: "t", title: "捎个话", description: "去捎话", rewardGold: 3, status: "accepted" },
  { id: "q_done", giverId: "g", type: "fetch", itemName: "旧账", title: "旧账", description: "已结清", rewardGold: 5, status: "completed" },
];

const getQuests = vi.fn(async () => ({ characterId: "c1", quests: QUESTS }));
const getInventory = vi.fn(async () => ({ characterId: "c1", gold: 50, slots: 12, items: [{ id: "i1", ownerId: "c1", kind: "consumable", name: "茶饼", qty: 1 }] }));
const getCharacters = vi.fn(async () => [{ id: "g", name: "王掌柜", role: "vendor", nickname: "", location: "sq", emotion: "neutral", currentAction: null }]);
vi.mock("../../../services/api-client", () => ({
  apiClient: {
    getQuests: (...a: unknown[]) => getQuests(...(a as [])),
    getInventory: (...a: unknown[]) => getInventory(...(a as [])),
    getCharacters: (...a: unknown[]) => getCharacters(...(a as [])),
    getWorldTime: () => Promise.resolve({ day: 1, tick: 0, timeString: "08:00", period: "" }),
  },
}));

class FakeBus {
  private m = new Map<string, Set<(...a: unknown[]) => void>>();
  on(e: string, f: (...a: unknown[]) => void) { (this.m.get(e) ?? this.m.set(e, new Set()).get(e)!).add(f); return this; }
  off(e: string, f: (...a: unknown[]) => void) { this.m.get(e)?.delete(f); return this; }
  emit(e: string, ...a: unknown[]) { this.m.get(e)?.forEach((f) => f(...a)); return true; }
}

// Mirrors ModalLayer: the journal exists only while mode === "quest_journal".
function Harness() {
  const { mode } = useInteractionUiState();
  const { openQuestJournal } = useInteractionUiActions();
  useEffect(() => { openQuestJournal(); }, [openQuestJournal]);
  return (
    <>
      <div data-testid="mode">{mode}</div>
      {mode === "quest_journal" ? <QuestJournal /> : null}
    </>
  );
}

function setup(bus: FakeBus) {
  (window as unknown as { __WX_CONTROL__?: unknown }).__WX_CONTROL__ = { id: "c1" };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrap = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <EventBusProvider eventBus={bus as never}>
        <ControlledCharacterProvider>
          <InteractionUiProvider>
            <InteractionPauseProvider>
              <ToastViewport>{children}</ToastViewport>
            </InteractionPauseProvider>
          </InteractionUiProvider>
        </ControlledCharacterProvider>
      </EventBusProvider>
    </QueryClientProvider>
  );
  return render(<Harness />, { wrapper: wrap });
}

beforeEach(() => {
  __resetQuestTrackingForTests({});
  getQuests.mockReset();
  getQuests.mockResolvedValue({ characterId: "c1", quests: QUESTS });
  getInventory.mockClear();
  getCharacters.mockClear();
});

async function openTab(tab: "in_progress" | "ready_to_complete" | "completed") {
  await waitFor(() => expect(screen.getByTestId(`quest-tab-${tab}`)).toBeInTheDocument());
  act(() => fireEvent.click(screen.getByTestId(`quest-tab-${tab}`)));
}

describe("QuestJournal", () => {
  it("categorizes accepted quests into ready/in-progress and lists completed", async () => {
    setup(new FakeBus());
    await waitFor(() => expect(screen.getByTestId("quest-journal")).toBeInTheDocument());

    // Ready-to-complete: the fetch quest owns its item → ready (UI hint only).
    await openTab("ready_to_complete");
    expect(await screen.findByTestId("quest-row-q_fetch")).toBeInTheDocument();

    // In-progress tab → the talk quest (server-only completion, never "ready").
    await openTab("in_progress");
    expect(await screen.findByTestId("quest-row-q_talk")).toBeInTheDocument();

    // Completed tab → the finished quest.
    await openTab("completed");
    expect(await screen.findByTestId("quest-row-q_done")).toBeInTheDocument();
  });

  it("toggling track marks the selected quest as tracked", async () => {
    setup(new FakeBus());
    await openTab("ready_to_complete");
    const row = await screen.findByTestId("quest-row-q_fetch");
    // Select the quest (desktop shows its details + track toggle).
    act(() => fireEvent.click(row.querySelector("button")!));
    const toggle = await screen.findByTestId("quest-track-toggle");
    act(() => fireEvent.click(toggle));
    await waitFor(() =>
      expect(screen.getByTestId("quest-row-q_fetch")).toHaveAttribute("data-tracked"),
    );
  });

  it("an empty tab stays open (no auto-bounce to a non-empty tab)", async () => {
    // Only an in-progress quest → 可复命 / 已完成 are empty but must be openable.
    getQuests.mockResolvedValue({ characterId: "c1", quests: [QUESTS[1]] });
    setup(new FakeBus());
    await openTab("completed");
    // Stays on the (empty) completed tab and shows its empty message; it does
    // NOT bounce back to in_progress (the old bug).
    expect(await screen.findByText("ui.quest.noCompleted")).toBeInTheDocument();
    expect(screen.queryByTestId("quest-row-q_talk")).not.toBeInTheDocument();
  });

  it("freezes the world on open and resumes on close", async () => {
    const bus = new FakeBus();
    const freeze: boolean[] = [];
    bus.on("dialogue_active", (v) => freeze.push(v as boolean));
    setup(bus);
    await waitFor(() => expect(screen.getByTestId("quest-journal")).toBeInTheDocument());
    expect(freeze).toEqual([true]);
    act(() => fireEvent.click(screen.getByTestId("quest-journal-close-btn")));
    await waitFor(() => expect(screen.queryByTestId("quest-journal")).not.toBeInTheDocument());
    expect(freeze).toEqual([true, false]);
    expect(screen.getByTestId("mode").textContent).toBe("exploring");
  });
});
