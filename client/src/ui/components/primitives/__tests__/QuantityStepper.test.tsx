import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { QuantityStepper } from "../QuantityStepper";

describe("QuantityStepper", () => {
  it("disables decrease at min and increase at max", () => {
    const { rerender } = render(
      <QuantityStepper value={0} min={0} max={5} onChange={() => {}}
        decreaseLabel="dec" increaseLabel="inc" />,
    );
    expect(screen.getByRole("button", { name: "dec" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "inc" })).toBeEnabled();
    rerender(
      <QuantityStepper value={5} min={0} max={5} onChange={() => {}}
        decreaseLabel="dec" increaseLabel="inc" />,
    );
    expect(screen.getByRole("button", { name: "inc" })).toBeDisabled();
  });

  it("emits clamped increments and decrements", async () => {
    const onChange = vi.fn();
    render(
      <QuantityStepper value={2} min={0} max={5} onChange={onChange}
        decreaseLabel="dec" increaseLabel="inc" />,
    );
    await userEvent.click(screen.getByRole("button", { name: "inc" }));
    expect(onChange).toHaveBeenLastCalledWith(3);
    await userEvent.click(screen.getByRole("button", { name: "dec" }));
    expect(onChange).toHaveBeenLastCalledWith(1);
  });
});
