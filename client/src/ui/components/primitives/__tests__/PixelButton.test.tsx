import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PixelButton } from "../PixelButton";

describe("PixelButton", () => {
  it("fires onClick when enabled", async () => {
    const onClick = vi.fn();
    render(<PixelButton onClick={onClick}>Go</PixelButton>);
    await userEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("does not fire when disabled", async () => {
    const onClick = vi.fn();
    render(
      <PixelButton disabled onClick={onClick}>
        Go
      </PixelButton>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(onClick).not.toHaveBeenCalled();
  });

  it("does not fire while loading and sets aria-busy", async () => {
    const onClick = vi.fn();
    render(
      <PixelButton loading onClick={onClick}>
        Go
      </PixelButton>,
    );
    const btn = screen.getByRole("button");
    expect(btn).toHaveAttribute("aria-busy", "true");
    await userEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("honours the type attribute", () => {
    render(<PixelButton type="submit">Submit</PixelButton>);
    expect(screen.getByRole("button")).toHaveAttribute("type", "submit");
  });

  it("activates via keyboard", async () => {
    const onClick = vi.fn();
    render(<PixelButton onClick={onClick}>Go</PixelButton>);
    screen.getByRole("button").focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard(" ");
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("passes through aria-label", () => {
    render(<PixelButton aria-label="Confirm action">✓</PixelButton>);
    expect(
      screen.getByRole("button", { name: "Confirm action" }),
    ).toBeInTheDocument();
  });
});
