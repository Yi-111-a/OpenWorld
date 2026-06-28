import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ItemSlot } from "../ItemSlot";

describe("ItemSlot", () => {
  it("exposes its aria-label and pressed state when selected", () => {
    render(<ItemSlot aria-label="Healing draught" selected />);
    const btn = screen.getByRole("button", { name: "Healing draught" });
    expect(btn).toHaveAttribute("aria-pressed", "true");
  });

  it("is disabled when disabled", () => {
    render(<ItemSlot aria-label="Locked slot" disabled />);
    expect(screen.getByRole("button", { name: "Locked slot" })).toBeDisabled();
  });

  it("renders a quantity greater than one", () => {
    render(<ItemSlot aria-label="Arrows" quantity={12} />);
    expect(screen.getByText("12")).toBeInTheDocument();
  });

  it("hides quantity for single items", () => {
    render(<ItemSlot aria-label="Sword" quantity={1} />);
    expect(screen.queryByText("1")).not.toBeInTheDocument();
  });
});
