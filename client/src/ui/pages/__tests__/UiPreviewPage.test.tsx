import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { UiPreviewPage } from "../UiPreviewPage";

// Smoke test: the dev /ui-preview page must compose every primitive without
// throwing. (In production this page is dead-code-eliminated via import.meta.env.DEV.)
describe("UiPreviewPage", () => {
  it("mounts and renders the section scaffold", () => {
    render(<UiPreviewPage />);
    // Background/width switch options are static, language-independent.
    expect(screen.getByRole("combobox", { name: /background/i })).toBeInTheDocument();
    // Several primitives are present (buttons rendered across variants).
    expect(screen.getAllByRole("button").length).toBeGreaterThan(5);
  });
});
