import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CharacterAnchorCard } from "../CharacterAnchorCard";

const base = {
  name: "李铁柱",
  role: "铁匠",
  emotion: "neutral",
  placement: "top" as const,
  onDetails: () => {},
};

describe("CharacterAnchorCard", () => {
  it("not possessing → offers possession, no F button", () => {
    render(<CharacterAnchorCard {...base} state="possess" />);
    expect(screen.getByText("李铁柱")).toBeInTheDocument();
    expect(screen.queryByTestId("anchor-interact")).not.toBeInTheDocument();
    expect(screen.getByText("ui.character.possess")).toBeInTheDocument();
    expect(screen.getByTestId("anchor-details")).toBeInTheDocument();
  });

  it("possessing + in range → shows the F interact button", () => {
    const onInteract = vi.fn();
    render(<CharacterAnchorCard {...base} state="interact" onInteract={onInteract} />);
    const btn = screen.getByTestId("anchor-interact");
    expect(btn).toBeInTheDocument();
    fireEvent.click(btn);
    expect(onInteract).toHaveBeenCalledTimes(1);
  });

  it("possessing + too far → shows approach hint, no F button", () => {
    render(<CharacterAnchorCard {...base} state="approach" />);
    expect(screen.getByTestId("anchor-approach")).toBeInTheDocument();
    expect(screen.queryByTestId("anchor-interact")).not.toBeInTheDocument();
  });

  it("selecting the controlled character → shows control state + release hint", () => {
    render(<CharacterAnchorCard {...base} state="controlled_self" />);
    expect(screen.getByText("ui.character.currentlyControlled")).toBeInTheDocument();
    expect(screen.getByText("ui.character.release")).toBeInTheDocument();
    expect(screen.queryByTestId("anchor-interact")).not.toBeInTheDocument();
  });

  it("unavailable target → safe state text, details still available", () => {
    render(<CharacterAnchorCard {...base} state="unavailable" />);
    expect(screen.getByTestId("anchor-unavailable")).toBeInTheDocument();
    expect(screen.getByTestId("anchor-details")).toBeInTheDocument();
  });

  it("details button fires onDetails", () => {
    const onDetails = vi.fn();
    render(<CharacterAnchorCard {...base} state="possess" onDetails={onDetails} />);
    fireEvent.click(screen.getByTestId("anchor-details"));
    expect(onDetails).toHaveBeenCalledTimes(1);
  });

  it("pending interaction disables the F button", () => {
    render(<CharacterAnchorCard {...base} state="interact" interactPending onInteract={() => {}} />);
    expect(screen.getByTestId("anchor-interact")).toBeDisabled();
  });
});
