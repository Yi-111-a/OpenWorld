import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { InteractionPrompt } from "../InteractionPrompt";

describe("InteractionPrompt", () => {
  it("shows the F interact hint and never intercepts pointer events", () => {
    render(<InteractionPrompt variant="interact" />);
    const node = screen.getByTestId("interaction-prompt");
    expect(node.style.pointerEvents).toBe("none");
    expect(screen.getByText("ui.character.interact")).toBeInTheDocument();
    // KeyboardHint renders the F glyph.
    expect(screen.getByText("F")).toBeInTheDocument();
  });

  it("shows the approach hint variant", () => {
    render(<InteractionPrompt variant="approach" />);
    expect(screen.getByText("ui.character.approachToInteract")).toBeInTheDocument();
    expect(screen.queryByText("F")).not.toBeInTheDocument();
  });
});
