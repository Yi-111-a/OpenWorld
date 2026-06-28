// Pure edge-flipping placement for the character anchor card (Phase 3).
//
// Given a target point (character body-center, page coords) and the card size,
// decide where the card goes (top / right / left / bottom), keeping it inside
// the viewport with a safe margin and away from HUD exclusion zones. Hysteresis
// keeps it from flickering between sides on tiny movements. No DOM, no React.

export type AnchorPlacement = "top" | "right" | "bottom" | "left";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AnchorPlacementInput {
  /** Target point (e.g. character body center), page coords. */
  anchorX: number;
  anchorY: number;
  cardWidth: number;
  cardHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  /** Safe margin from viewport edges. Default 12. */
  margin?: number;
  /** Gap between the target point and the card. Default 16. */
  gap?: number;
  /** HUD zones the card should avoid overlapping (top status, bottom-left card). */
  exclusionRects?: Rect[];
  /** Previous placement, for hysteresis (avoid left/right jitter). */
  previousPlacement?: AnchorPlacement | null;
}

export interface AnchorPlacementResult {
  /** Top-left of the card, page coords (already clamped into the viewport). */
  x: number;
  y: number;
  placement: AnchorPlacement;
}

const ORDER: AnchorPlacement[] = ["top", "right", "left", "bottom"];

function rawCardRect(
  placement: AnchorPlacement,
  i: AnchorPlacementInput,
): Rect {
  const { anchorX, anchorY, cardWidth: w, cardHeight: h } = i;
  const gap = i.gap ?? 16;
  switch (placement) {
    case "top":
      return { x: anchorX - w / 2, y: anchorY - gap - h, width: w, height: h };
    case "bottom":
      return { x: anchorX - w / 2, y: anchorY + gap, width: w, height: h };
    case "right":
      return { x: anchorX + gap, y: anchorY - h / 2, width: w, height: h };
    case "left":
      return { x: anchorX - gap - w, y: anchorY - h / 2, width: w, height: h };
  }
}

function intersects(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function fitsInViewport(rect: Rect, i: AnchorPlacementInput): boolean {
  const margin = i.margin ?? 12;
  return (
    rect.x >= margin &&
    rect.y >= margin &&
    rect.x + rect.width <= i.viewportWidth - margin &&
    rect.y + rect.height <= i.viewportHeight - margin
  );
}

function avoidsExclusions(rect: Rect, i: AnchorPlacementInput): boolean {
  return !(i.exclusionRects ?? []).some((ex) => intersects(rect, ex));
}

function clampIntoViewport(rect: Rect, i: AnchorPlacementInput): { x: number; y: number } {
  const margin = i.margin ?? 12;
  const maxX = Math.max(margin, i.viewportWidth - margin - rect.width);
  const maxY = Math.max(margin, i.viewportHeight - margin - rect.height);
  return {
    x: Math.min(Math.max(rect.x, margin), maxX),
    y: Math.min(Math.max(rect.y, margin), maxY),
  };
}

/** Visible-area score (after clamping) minus exclusion overlap — higher better. */
function score(placement: AnchorPlacement, i: AnchorPlacementInput): number {
  const raw = rawCardRect(placement, i);
  const clamped = { ...raw, ...clampIntoViewport(raw, i) };
  const overlap = (i.exclusionRects ?? []).reduce((sum, ex) => {
    const ix = Math.max(0, Math.min(clamped.x + clamped.width, ex.x + ex.width) - Math.max(clamped.x, ex.x));
    const iy = Math.max(0, Math.min(clamped.y + clamped.height, ex.y + ex.height) - Math.max(clamped.y, ex.y));
    return sum + ix * iy;
  }, 0);
  return -overlap;
}

export function calculateAnchorPlacement(
  input: AnchorPlacementInput,
): AnchorPlacementResult {
  const candidates: { placement: AnchorPlacement; rect: Rect; ok: boolean }[] = ORDER.map(
    (placement) => {
      const rect = rawCardRect(placement, input);
      return {
        placement,
        rect,
        ok: fitsInViewport(rect, input) && avoidsExclusions(rect, input),
      };
    },
  );

  // Hysteresis: if the previous placement still fully fits, keep it.
  if (input.previousPlacement) {
    const prev = candidates.find((c) => c.placement === input.previousPlacement);
    if (prev?.ok) {
      const { x, y } = clampIntoViewport(prev.rect, input);
      return { x, y, placement: prev.placement };
    }
  }

  // Otherwise first fully-fitting candidate in priority order.
  const firstFit = candidates.find((c) => c.ok);
  if (firstFit) {
    const { x, y } = clampIntoViewport(firstFit.rect, input);
    return { x, y, placement: firstFit.placement };
  }

  // Nothing fully fits — pick the least-bad (max score) and clamp.
  let best = candidates[0];
  let bestScore = score(best.placement, input);
  for (const c of candidates.slice(1)) {
    const s = score(c.placement, input);
    if (s > bestScore) {
      best = c;
      bestScore = s;
    }
  }
  const { x, y } = clampIntoViewport(best.rect, input);
  return { x, y, placement: best.placement };
}
