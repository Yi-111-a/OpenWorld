import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import { EventFeedButton } from "../EventFeedButton";
import { renderHud } from "./_helpers";
import type { SimulationEvent } from "../../../../types/api";

function ev(id: string, type = "movement"): SimulationEvent {
  return {
    id,
    type,
    gameDay: 1,
    gameTick: 1,
    data: {},
    createdAt: "2026-01-01T00:00:00Z",
  };
}

describe("EventFeedButton", () => {
  it("shows the unread count for events not yet read", () => {
    renderHud(<EventFeedButton />, { events: [ev("a"), ev("b"), ev("c")] });
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("marks important unread events distinctly", () => {
    const { container } = renderHud(<EventFeedButton />, {
      events: [ev("a", "combat"), ev("b")],
    });
    const badge = container.querySelector(".wx-eft__badge");
    expect(badge).toHaveAttribute("data-important");
  });

  it("renders no badge when there are no events", () => {
    const { container } = renderHud(<EventFeedButton />, { events: [] });
    expect(container.querySelector(".wx-eft__badge")).toBeNull();
  });
});
