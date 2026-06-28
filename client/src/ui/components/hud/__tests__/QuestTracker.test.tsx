import { describe, it, expect, beforeEach, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import type { QuestInfo } from "../../../../types/api";

const getQuests = vi.fn();
vi.mock("../../../services/api-client", () => ({
  apiClient: {
    getWorldTime: () =>
      Promise.resolve({ day: 1, tick: 0, timeString: "08:00", period: "" }),
    getQuests: (id: string) => getQuests(id),
  },
}));

import { QuestTracker } from "../QuestTracker";
import { renderHud, setControlled } from "./_helpers";

function quest(id: string, status: QuestInfo["status"], title: string): QuestInfo {
  return {
    id,
    giverId: "g",
    type: "fetch",
    title,
    description: "",
    rewardGold: 10,
    status,
  };
}

describe("QuestTracker", () => {
  beforeEach(() => getQuests.mockReset());

  it("is hidden when there are no accepted quests", async () => {
    getQuests.mockResolvedValue({
      characterId: "c1",
      quests: [quest("o", "offered", "Offered"), quest("c", "completed", "Done")],
    });
    setControlled("c1");
    const { container } = renderHud(<QuestTracker />);
    await waitFor(() => expect(getQuests).toHaveBeenCalled());
    expect(container.querySelector(".wx-qt")).toBeNull();
    expect(screen.queryByText("Offered")).not.toBeInTheDocument();
  });

  it("shows only accepted quests, capped at 3", async () => {
    getQuests.mockResolvedValue({
      characterId: "c1",
      quests: [
        quest("a1", "accepted", "Quest 1"),
        quest("a2", "accepted", "Quest 2"),
        quest("a3", "accepted", "Quest 3"),
        quest("a4", "accepted", "Quest 4"),
        quest("o", "offered", "Offered"),
      ],
    });
    setControlled("c1");
    renderHud(<QuestTracker />);
    expect(await screen.findByText("Quest 1")).toBeInTheDocument();
    expect(screen.getByText("Quest 3")).toBeInTheDocument();
    expect(screen.queryByText("Quest 4")).not.toBeInTheDocument();
    expect(screen.queryByText("Offered")).not.toBeInTheDocument();
  });
});
