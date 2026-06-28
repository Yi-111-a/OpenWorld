import { describe, it, expect } from "vitest";
import {
  calculateAnchorPlacement,
  type Rect,
} from "../calculateAnchorPlacement";

const CARD = { cardWidth: 240, cardHeight: 120 };
const VIEW = { viewportWidth: 1920, viewportHeight: 1080 };

function place(anchorX: number, anchorY: number, extra: Partial<Parameters<typeof calculateAnchorPlacement>[0]> = {}) {
  return calculateAnchorPlacement({ anchorX, anchorY, ...CARD, ...VIEW, ...extra });
}

describe("calculateAnchorPlacement", () => {
  it("defaults to top in open center space", () => {
    const r = place(960, 540);
    expect(r.placement).toBe("top");
    // centered horizontally, above the anchor
    expect(r.x).toBe(960 - 120);
    expect(r.y).toBe(540 - 16 - 120);
  });

  it("flips to bottom near the top edge", () => {
    expect(place(960, 40).placement).toBe("bottom");
  });

  it("flips to right near the left edge", () => {
    expect(place(20, 540).placement).toBe("right");
  });

  it("flips to left near the right edge", () => {
    expect(place(1900, 540).placement).toBe("left");
  });

  it("keeps top near the bottom edge (top still fits)", () => {
    expect(place(960, 1050).placement).toBe("top");
  });

  it("never overflows the viewport at the four corners", () => {
    const margin = 12;
    for (const [x, y] of [
      [40, 40],
      [1900, 40],
      [40, 1040],
      [1900, 1040],
    ] as const) {
      const r = place(x, y);
      expect(r.x).toBeGreaterThanOrEqual(margin);
      expect(r.y).toBeGreaterThanOrEqual(margin);
      expect(r.x + CARD.cardWidth).toBeLessThanOrEqual(VIEW.viewportWidth - margin);
      expect(r.y + CARD.cardHeight).toBeLessThanOrEqual(VIEW.viewportHeight - margin);
    }
  });

  it("stays inside a 768x1024 portrait viewport", () => {
    const r = calculateAnchorPlacement({
      anchorX: 700,
      anchorY: 980,
      ...CARD,
      viewportWidth: 768,
      viewportHeight: 1024,
    });
    expect(r.x).toBeGreaterThanOrEqual(12);
    expect(r.x + CARD.cardWidth).toBeLessThanOrEqual(768 - 12);
    expect(r.y + CARD.cardHeight).toBeLessThanOrEqual(1024 - 12);
  });

  it("avoids a HUD exclusion rect (bottom strip → prefers top)", () => {
    const exclusion: Rect = { x: 0, y: 760, width: 1920, height: 320 };
    const r = place(150, 700, { exclusionRects: [exclusion] });
    expect(r.placement).toBe("top");
    // result rect does not intersect the exclusion
    const intersects =
      r.x < exclusion.x + exclusion.width &&
      r.x + CARD.cardWidth > exclusion.x &&
      r.y < exclusion.y + exclusion.height &&
      r.y + CARD.cardHeight > exclusion.y;
    expect(intersects).toBe(false);
  });

  it("applies hysteresis: keeps previous placement while it still fits", () => {
    // At center both top and right fit; previous=right → stays right (no jitter).
    expect(place(960, 540, { previousPlacement: "right" }).placement).toBe("right");
    // But if previous no longer fits, it re-flips.
    expect(place(20, 540, { previousPlacement: "left" }).placement).toBe("right");
  });

  it("reacts to card-size changes", () => {
    const small = calculateAnchorPlacement({ anchorX: 960, anchorY: 80, cardWidth: 200, cardHeight: 40, ...VIEW });
    const large = calculateAnchorPlacement({ anchorX: 960, anchorY: 80, cardWidth: 200, cardHeight: 400, ...VIEW });
    // A 40px-tall card fits above y=80; a 400px-tall one cannot.
    expect(small.placement).toBe("top");
    expect(large.placement).not.toBe("top");
  });
});
