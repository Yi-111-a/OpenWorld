import { describe, it, expect, beforeEach, vi } from "vitest";
import { screen } from "@testing-library/react";
import type { QuestInfo } from "../../../../types/api";

const getQuests = vi.fn();
vi.mock("../../../services/api-client", () => ({
  apiClient: {
    getWorldTime: () =>
      Promise.resolve({ day: 1, tick: 0, timeString: "08:00", period: "" }),
    getQuests: (id: string) => getQuests(id),
    getInventory: (id: string) =>
      Promise.resolve({ characterId: id, gold: 0, slots: 12, items: [] }),
    getCharacters: () => Promise.resolve([]),
  },
}));

import { QuestTracker } from "../QuestTracker";
import { __resetQuestTrackingForTests } from "../../../quests";
import { renderHud, setControlled } from "./_helpers";

function quest(id: string, status: QuestInfo["status"], title: string): QuestInfo {
  return { id, giverId: "g", type: "fetch", title, description: "", rewardGold: 10, status };
}

describe("QuestTracker (tracked quests only)", () => {
  beforeEach(() => {
    getQuests.mockReset();
    __resetQuestTrackingForTests({});
  });

  it("is hidden when nothing is tracked, even if quests are accepted", async () => {
    getQuests.mockResolvedValue({
      characterId: "c1",
      quests: [quest("a1", "accepted", "Quest 1"), quest("a2", "accepted", "Quest 2")],
    });
    setControlled("c1");
    const { container } = renderHud(<QuestTracker />);
    // Nothing tracked → tracker renders nothing.
    expect(container.querySelector(".wx-qt")).toBeNull();
    expect(screen.queryByText("Quest 1")).not.toBeInTheDocument();
  });

  it("shows only the tracked, still-accepted quests (capped at 3)", async () => {
    __resetQuestTrackingForTests({ c1: ["a1", "a2", "a3"] });
    getQuests.mockResolvedValue({
      characterId: "c1",
      quests: [
        quest("a1", "accepted", "Quest 1"),
        quest("a2", "accepted", "Quest 2"),
        quest("a3", "accepted", "Quest 3"),
        quest("a4", "accepted", "Quest 4"), // accepted but NOT tracked
        quest("done", "completed", "Done"),
      ],
    });
    setControlled("c1");
    renderHud(<QuestTracker />);
    expect(await screen.findByText("Quest 1")).toBeInTheDocument();
    expect(screen.getByText("Quest 3")).toBeInTheDocument();
    expect(screen.queryByText("Quest 4")).not.toBeInTheDocument(); // untracked
  });

  it("does not show a tracked quest that is no longer accepted (e.g. completed)", async () => {
    __resetQuestTrackingForTests({ c1: ["a1", "done"] });
    getQuests.mockResolvedValue({
      characterId: "c1",
      quests: [quest("a1", "accepted", "Quest 1"), quest("done", "completed", "Done")],
    });
    setControlled("c1");
    renderHud(<QuestTracker />);
    expect(await screen.findByText("Quest 1")).toBeInTheDocument();
    expect(screen.queryByText("Done")).not.toBeInTheDocument();
  });
});
