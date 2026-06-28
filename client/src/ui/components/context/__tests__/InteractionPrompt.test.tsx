import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { InteractionPrompt } from "../InteractionPrompt";

describe("InteractionPrompt", () => {
  it("renders a keycap-only [F] hint and never intercepts pointer events", () => {
    render(<InteractionPrompt />);
    const node = screen.getByTestId("interaction-prompt");
    expect(node.style.pointerEvents).toBe("none");
    expect(screen.getByText("F")).toBeInTheDocument();
  });

  it("has no '互动' / interact label text", () => {
    render(<InteractionPrompt />);
    const node = screen.getByTestId("interaction-prompt");
    // Only the keycap glyph — no label key/text.
    expect(node.textContent).toBe("F");
    expect(node.textContent).not.toContain("互动");
    expect(node.textContent).not.toContain("interact");
    expect(node.textContent).not.toContain("ui.character");
  });

  it("uses no large panel wrapper (PixelPanel / wx-panel / wx-frame-fallback)", () => {
    const { container } = render(<InteractionPrompt />);
    expect(container.querySelector(".wx-panel")).toBeNull();
    expect(container.querySelector(".wx-frame-fallback")).toBeNull();
    // The only frame present is the small keycap's nine-slice.
    expect(container.querySelector(".wx-kbd__cap")).toBeTruthy();
  });
});
