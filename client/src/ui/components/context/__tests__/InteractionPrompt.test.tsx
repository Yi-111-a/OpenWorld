import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { InteractionPrompt } from "../InteractionPrompt";

describe("InteractionPrompt", () => {
  it("renders plain bracketed [F] text and never intercepts pointer events", () => {
    render(<InteractionPrompt />);
    const node = screen.getByTestId("interaction-prompt");
    expect(node.style.pointerEvents).toBe("none");
    expect(node.textContent).toContain("[F]");
  });

  it("uses NO keycap sprite / wood frame / panel wrapper", () => {
    const { container } = render(<InteractionPrompt />);
    // Plain text only — none of the framed/keycap primitives.
    expect(container.querySelector(".wx-kbd")).toBeNull();
    expect(container.querySelector(".wx-kbd__cap")).toBeNull();
    expect(container.querySelector(".wx-frame")).toBeNull();
    expect(container.querySelector(".wx-panel")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });
});
