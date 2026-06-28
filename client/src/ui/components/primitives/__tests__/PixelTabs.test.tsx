import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { PixelTabs } from "../PixelTabs";

function Harness() {
  const [value, setValue] = useState("a");
  return (
    <PixelTabs
      aria-label="t"
      value={value}
      onChange={setValue}
      items={[
        { id: "a", label: "A", content: <p>panel a</p> },
        { id: "b", label: "B", content: <p>panel b</p> },
        { id: "c", label: "C", disabled: true },
      ]}
    />
  );
}

describe("PixelTabs", () => {
  it("selects with arrow keys and reflects aria-selected", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const tabA = screen.getByRole("tab", { name: "A" });
    expect(tabA).toHaveAttribute("aria-selected", "true");
    tabA.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "B" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("skips disabled tabs and marks them disabled", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const tabC = screen.getByRole("tab", { name: "C" });
    expect(tabC).toBeDisabled();
    // From B, ArrowRight wraps back to A (skipping disabled C).
    screen.getByRole("tab", { name: "A" }).focus();
    await user.keyboard("{ArrowLeft}"); // wraps to B (last enabled)
    expect(screen.getByRole("tab", { name: "B" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});
