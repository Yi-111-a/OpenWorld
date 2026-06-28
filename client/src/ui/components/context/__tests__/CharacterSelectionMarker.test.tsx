import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { createRef } from "react";
import { CharacterSelectionMarker } from "../CharacterSelectionMarker";

describe("CharacterSelectionMarker", () => {
  it("is decorative and never intercepts clicks", () => {
    const { container } = render(<CharacterSelectionMarker />);
    const marker = container.querySelector(".wx-selection-marker") as HTMLElement;
    expect(marker).toBeTruthy();
    expect(marker.style.pointerEvents).toBe("none");
    expect(marker.getAttribute("aria-hidden")).toBe("true");
    // Starts hidden until the RAF places it.
    expect(marker.style.visibility).toBe("hidden");
  });

  it("marks the controlled variant distinctly", () => {
    const { container } = render(<CharacterSelectionMarker controlled />);
    const marker = container.querySelector(".wx-selection-marker") as HTMLElement;
    expect(marker.getAttribute("data-controlled")).toBe("true");
  });

  it("forwards a ref for transform positioning", () => {
    const ref = createRef<HTMLDivElement>();
    render(<CharacterSelectionMarker ref={ref} />);
    expect(ref.current).toBeInstanceOf(HTMLDivElement);
  });
});
