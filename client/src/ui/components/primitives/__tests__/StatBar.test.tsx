import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { StatBar } from "../StatBar";

function fillWidth(container: HTMLElement): string {
  const fill = container.querySelector(".wx-bar__fill") as HTMLElement;
  return fill.style.width;
}

describe("StatBar", () => {
  it("renders a proportional fill for a normal value", () => {
    const { container } = render(<StatBar current={50} max={100} />);
    expect(fillWidth(container)).toBe("50%");
  });

  it("clamps current<0 to 0%", () => {
    const { container } = render(<StatBar current={-10} max={100} />);
    expect(fillWidth(container)).toBe("0%");
  });

  it("clamps current>max to 100%", () => {
    const { container } = render(<StatBar current={150} max={100} />);
    expect(fillWidth(container)).toBe("100%");
  });

  it("treats max=0 as empty", () => {
    const { container } = render(<StatBar current={5} max={0} />);
    expect(fillWidth(container)).toBe("0%");
  });

  it("marks loading state as busy", () => {
    const { container } = render(
      <StatBar current={undefined} max={undefined} loading />,
    );
    const meter = container.querySelector('[role="meter"]') as HTMLElement;
    expect(meter).toHaveAttribute("aria-busy", "true");
    expect(fillWidth(container)).toBe("0%");
  });
});
