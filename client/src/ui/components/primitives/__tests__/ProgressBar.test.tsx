import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ProgressBar } from "../ProgressBar";

function fillWidth(container: HTMLElement): string {
  return (container.querySelector(".wx-bar__fill") as HTMLElement).style.width;
}

describe("ProgressBar", () => {
  it("clamps values within [0, max]", () => {
    const { container, rerender } = render(<ProgressBar value={3} max={5} />);
    expect(fillWidth(container)).toBe("60%");
    rerender(<ProgressBar value={-2} max={5} />);
    expect(fillWidth(container)).toBe("0%");
    rerender(<ProgressBar value={99} max={5} />);
    expect(fillWidth(container)).toBe("100%");
  });

  it("handles max<=0 gracefully", () => {
    const { container } = render(<ProgressBar value={3} max={0} />);
    expect(fillWidth(container)).toBe("0%");
  });

  it("omits numeric aria values when indeterminate", () => {
    render(<ProgressBar value={null} indeterminate label="gen" />);
    const bar = screen.getByRole("progressbar", { name: "gen" });
    expect(bar).not.toHaveAttribute("aria-valuenow");
  });
});
