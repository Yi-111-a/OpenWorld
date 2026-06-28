import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { KeyboardHint } from "../KeyboardHint";

describe("KeyboardHint", () => {
  it("renders a single key glyph and label", () => {
    render(<KeyboardHint keyLabel="F" label="Interact" />);
    expect(screen.getByText("F")).toBeInTheDocument();
    expect(screen.getByText("Interact")).toBeInTheDocument();
  });

  it("renders Esc", () => {
    render(<KeyboardHint keyLabel="Esc" />);
    expect(screen.getByText("Esc")).toBeInTheDocument();
  });

  it("renders a combo with a separator", () => {
    render(<KeyboardHint keyLabel={["Shift", "F"]} label="Run" />);
    expect(screen.getByText("Shift")).toBeInTheDocument();
    expect(screen.getByText("F")).toBeInTheDocument();
    expect(screen.getByText("+")).toBeInTheDocument();
  });
});
