import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { UiIcon } from "../UiIcon";
import { worldxWoodAssets } from "../../../theme/worldx-wood-assets";

describe("UiIcon", () => {
  it("resolves the semantic name to the mapped asset path", () => {
    const { container } = render(<UiIcon name="menu" label="Menu" />);
    const img = container.querySelector("img");
    expect(img?.getAttribute("src")).toBe(worldxWoodAssets.icons.iconMenu.path);
  });

  it("is aria-hidden when decorative", () => {
    const { container } = render(<UiIcon name="coin" decorative />);
    const span = container.querySelector(".wx-icon");
    expect(span).toHaveAttribute("aria-hidden", "true");
    expect(span).not.toHaveAttribute("role");
  });

  it("exposes role=img and the label when meaningful", () => {
    render(<UiIcon name="heart" label="Health" />);
    const el = screen.getByRole("img", { name: "Health" });
    expect(el).toBeInTheDocument();
  });

  it("marks alias mappings via data-confidence for the preview", () => {
    const { container } = render(<UiIcon name="follow" label="Follow" />);
    expect(container.querySelector(".wx-icon")).toHaveAttribute(
      "data-confidence",
      "alias",
    );
  });
});
