import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DialogueQuestSummary } from "../DialogueQuestSummary";

describe("DialogueQuestSummary", () => {
  it("renders real quest metadata only", () => {
    render(<DialogueQuestSummary title="Fetch herbs" description="Bring 3 herbs" objective="0/3" rewardGold={10} />);
    expect(screen.getByText("Fetch herbs")).toBeInTheDocument();
    expect(screen.getByText("Bring 3 herbs")).toBeInTheDocument();
    expect(screen.getByTestId("quest-objective").textContent).toContain("0/3");
    expect(screen.getByTestId("quest-reward").textContent).toContain("10");
  });

  it("omits objective/reward when absent (never fabricated)", () => {
    render(<DialogueQuestSummary title="Talk" description="Say hi" />);
    expect(screen.queryByTestId("quest-objective")).not.toBeInTheDocument();
    expect(screen.queryByTestId("quest-reward")).not.toBeInTheDocument();
  });

  it("is read-only with no accept button by default (Phase 4)", () => {
    render(<DialogueQuestSummary title="Talk" description="Say hi" />);
    expect(screen.queryByTestId("quest-accept")).not.toBeInTheDocument();
  });

  it("shows accept only when an onAccept handler is provided", () => {
    const onAccept = vi.fn();
    render(<DialogueQuestSummary title="Talk" description="Say hi" onAccept={onAccept} />);
    fireEvent.click(screen.getByTestId("quest-accept"));
    expect(onAccept).toHaveBeenCalled();
  });
});
