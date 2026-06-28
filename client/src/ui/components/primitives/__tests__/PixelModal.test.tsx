import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { PixelModal } from "../PixelModal";
import { PixelButton } from "../PixelButton";

function Harness({
  closeOnOverlayClick = true,
}: {
  closeOnOverlayClick?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <PixelButton onClick={() => setOpen(true)}>open</PixelButton>
      <PixelModal
        open={open}
        onClose={() => setOpen(false)}
        title="Dialog"
        closeOnOverlayClick={closeOnOverlayClick}
      >
        <button>inside</button>
      </PixelModal>
    </div>
  );
}

describe("PixelModal", () => {
  it("opens, traps focus, closes on Esc, and restores focus", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "open" });
    opener.focus();
    await user.click(opener);

    const dialog = screen.getByRole("dialog", { name: "Dialog" });
    expect(dialog).toBeInTheDocument();
    // focus moved into the dialog
    expect(dialog.contains(document.activeElement)).toBe(true);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // focus restored to the trigger
    expect(document.activeElement).toBe(opener);
  });

  it("closes when the scrim is clicked (when enabled)", async () => {
    const user = userEvent.setup();
    render(<Harness closeOnOverlayClick />);
    await user.click(screen.getByRole("button", { name: "open" }));
    const overlay = document.querySelector(".wx-modal-overlay") as HTMLElement;
    await user.click(overlay);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the scrim inert to closing when disabled", async () => {
    const user = userEvent.setup();
    render(<Harness closeOnOverlayClick={false} />);
    await user.click(screen.getByRole("button", { name: "open" }));
    const overlay = document.querySelector(".wx-modal-overlay") as HTMLElement;
    await user.click(overlay);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
