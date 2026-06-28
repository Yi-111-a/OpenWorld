import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { NineSliceFrame } from "../NineSliceFrame";
import { worldxWoodAssets } from "../../../theme/worldx-wood-assets";

const sliceable = worldxWoodAssets.panels.panelMediumHorizontal; // nineSlice present
const fixed = worldxWoodAssets.panels.dividerHorizontal; // nineSlice null

describe("NineSliceFrame", () => {
  it("uses 9-slice mode and shows children for a sliceable asset", () => {
    render(
      <NineSliceFrame asset={sliceable}>
        <span>inside</span>
      </NineSliceFrame>,
    );
    const el = screen.getByText("inside").closest(".wx-frame");
    expect(el).toHaveClass("wx-nine-slice");
    expect(el).not.toHaveClass("wx-frame-fallback");
    expect(screen.getByText("inside")).toBeInTheDocument();
  });

  it("refuses to stretch a fixed-size asset and renders a CSS fallback", () => {
    render(
      <NineSliceFrame asset={fixed} fallbackVariant="wood">
        <span>content</span>
      </NineSliceFrame>,
    );
    const el = screen.getByText("content").closest(".wx-frame");
    expect(el).toHaveClass("wx-frame-fallback");
    expect(el).toHaveClass("wx-frame-fallback--wood");
    expect(el).not.toHaveClass("wx-nine-slice");
  });

  it("falls back but keeps content readable when no asset is given", () => {
    render(
      <NineSliceFrame asset={null}>
        <span>still here</span>
      </NineSliceFrame>,
    );
    expect(screen.getByText("still here")).toBeInTheDocument();
    expect(screen.getByText("still here").closest(".wx-frame")).toHaveClass(
      "wx-frame-fallback",
    );
  });
});
