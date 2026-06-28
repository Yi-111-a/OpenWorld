import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PixelDrawer } from "../PixelDrawer";

describe("PixelDrawer", () => {
  it("renders with the requested direction class", () => {
    render(
      <PixelDrawer open onClose={() => {}} direction="bottom" title="Menu">
        <button>item</button>
      </PixelDrawer>,
    );
    const dialog = screen.getByRole("dialog", { name: "Menu" });
    expect(dialog).toHaveClass("wx-drawer--bottom");
  });

  it("closes on Escape", async () => {
    const onClose = vi.fn();
    render(
      <PixelDrawer open onClose={onClose} direction="right" title="Menu">
        <button>item</button>
      </PixelDrawer>,
    );
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("moves focus into the drawer (focus trap active)", () => {
    render(
      <PixelDrawer open onClose={() => {}} direction="left" title="Menu">
        <button>item</button>
      </PixelDrawer>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.contains(document.activeElement)).toBe(true);
  });
});
