import { describe, it, expect, beforeEach } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { TutorialHint } from "../TutorialHint";
import { renderHud, setControlled } from "./_helpers";

describe("TutorialHint", () => {
  beforeEach(() => {
    localStorage.clear();
    setControlled(null);
  });

  it("shows the un-possessed copy and never mentions F-interaction", () => {
    renderHud(<TutorialHint />);
    // i18n is not initialised in unit tests → t() returns the keys, which are
    // still distinct and assert the correct (possess) branch.
    expect(screen.getByText("ui.tutorial.possess")).toBeInTheDocument();
    expect(screen.getByText("ui.tutorial.move")).toBeInTheDocument();
    expect(screen.getByText("ui.tutorial.pathfind")).toBeInTheDocument();
    // No F-interaction key/copy anywhere.
    expect(document.body.textContent).not.toMatch(/\bF\b.*互动|interact.*\bF\b/i);
  });

  it("switches to the possessed copy when controlling", () => {
    setControlled("hero");
    renderHud(<TutorialHint />);
    expect(screen.getByText("ui.tutorial.release")).toBeInTheDocument();
  });

  it("dismisses and persists to localStorage", () => {
    const { unmount } = renderHud(<TutorialHint />);
    fireEvent.click(screen.getByRole("button", { name: "ui.tutorial.dismiss" }));
    expect(screen.queryByText("ui.tutorial.possess")).not.toBeInTheDocument();
    expect(localStorage.getItem("worldx.ui.tutorial.v1")).toContain("dismissed");
    unmount();
    // Re-mount: stays dismissed.
    renderHud(<TutorialHint />);
    expect(screen.queryByText("ui.tutorial.possess")).not.toBeInTheDocument();
  });
});
