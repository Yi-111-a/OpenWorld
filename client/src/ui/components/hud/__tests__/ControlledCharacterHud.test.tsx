import { describe, it, expect, beforeEach, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";

const getNeeds = vi.fn();
vi.mock("../../../services/api-client", () => ({
  apiClient: {
    getWorldTime: () =>
      Promise.resolve({ day: 1, tick: 0, timeString: "08:00", period: "" }),
    getCharacterDetail: (id: string) =>
      Promise.resolve({
        profile: { name: "测试角色", role: "商人" },
        state: {},
        emotionLabel: "",
      }),
    getNeeds: (id: string) => getNeeds(id),
    getInventory: (id: string) =>
      Promise.resolve({ characterId: id, gold: 42, slots: 8, items: [] }),
    getQuests: (id: string) =>
      Promise.resolve({ characterId: id, quests: [] }),
  },
}));

import { ControlledCharacterHud } from "../ControlledCharacterHud";
import { renderHud, setControlled } from "./_helpers";

describe("ControlledCharacterHud", () => {
  beforeEach(() => {
    getNeeds.mockReset();
    getNeeds.mockResolvedValue({ characterId: "c1", hp: 30, stamina: 50, max: 100 });
  });

  it("renders nothing when no character is controlled", () => {
    setControlled(null);
    const { container } = renderHud(<ControlledCharacterHud />);
    expect(container.querySelector(".wx-cch")).toBeNull();
  });

  it("shows name, gold and HP when controlling", async () => {
    setControlled("c1");
    renderHud(<ControlledCharacterHud />);
    expect(await screen.findByText("测试角色")).toBeInTheDocument();
    expect(await screen.findByText("42")).toBeInTheDocument();
    // HP value text (compact bar) appears once needs resolve.
    await waitFor(() =>
      expect(screen.getAllByText(/30\/100/).length).toBeGreaterThan(0),
    );
  });

  it("keeps the rest usable when needs fails (independent degradation)", async () => {
    getNeeds.mockRejectedValue(new Error("boom"));
    setControlled("c1");
    renderHud(<ControlledCharacterHud />);
    // Name + gold still render despite needs error.
    expect(await screen.findByText("测试角色")).toBeInTheDocument();
    expect(await screen.findByText("42")).toBeInTheDocument();
    // HP/stamina show the unavailable placeholder, not a stale value.
    await waitFor(() =>
      expect(screen.getAllByText("—").length).toBeGreaterThan(0),
    );
  });
});
