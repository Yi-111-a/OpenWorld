import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DialogueOptions } from "../DialogueOptions";
import type { DialogueOption } from "../../../dialogue/dialogue-types";

const opts: DialogueOption[] = [
  { id: "a", label: "Buy", enabled: true, action: { type: "open_shop", npcId: "n" } },
  { id: "b", label: "Leave", enabled: true, action: { type: "close" } },
  { id: "c", label: "Locked", enabled: false, action: { type: "close" } },
];

describe("DialogueOptions", () => {
  it("renders nothing when there are no options", () => {
    const { container } = render(
      <DialogueOptions options={[]} focusIndex={0} onFocus={() => {}} onChoose={() => {}} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("marks the focused option selected and shows 1-based numbers", () => {
    render(<DialogueOptions options={opts} focusIndex={1} onFocus={() => {}} onChoose={() => {}} />);
    const list = screen.getByTestId("dialogue-options");
    const items = list.querySelectorAll('[role="option"]');
    expect(items[1].getAttribute("aria-selected")).toBe("true");
    expect(items[0].getAttribute("aria-selected")).toBe("false");
  });

  it("clicking an enabled option chooses it; disabled cannot be chosen", () => {
    const onChoose = vi.fn();
    render(<DialogueOptions options={opts} focusIndex={0} onFocus={() => {}} onChoose={onChoose} />);
    fireEvent.click(screen.getByTestId("dialogue-option-a"));
    expect(onChoose).toHaveBeenCalledWith(opts[0]);
    expect(screen.getByTestId("dialogue-option-c")).toBeDisabled();
  });

  it("hovering an option moves focus", () => {
    const onFocus = vi.fn();
    render(<DialogueOptions options={opts} focusIndex={0} onFocus={onFocus} onChoose={() => {}} />);
    fireEvent.mouseEnter(screen.getByTestId("dialogue-option-b"));
    expect(onFocus).toHaveBeenCalledWith(1);
  });

  it("shows a pending option as disabled", () => {
    render(<DialogueOptions options={opts} focusIndex={0} pendingId="a" onFocus={() => {}} onChoose={() => {}} />);
    expect(screen.getByTestId("dialogue-option-a")).toBeDisabled();
  });
});
