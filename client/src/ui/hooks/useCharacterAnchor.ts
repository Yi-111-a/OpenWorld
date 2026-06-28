import { useEffect, useRef, useState, type RefObject } from "react";
import {
  calculateAnchorPlacement,
  type AnchorPlacement,
  type Rect,
} from "../utils/calculateAnchorPlacement";
import { readCharacterScreenPosition } from "../utils/characterScreenPosition";

// Drives the on-screen position of a character-anchored overlay (selection
// marker / anchor card) via requestAnimationFrame.
//
// Performance contract (Phase 3 §七):
//   - RAF runs ONLY while a character is selected.
//   - Per-frame x/y is applied to `ref` via CSS transform — it NEVER enters
//     React state, so the card moving with the camera does not re-render the
//     HUD tree.
//   - React state changes ONLY when visible / placement / onScreen flip.
//   - Sub-pixel moves are ignored; the loop pauses while the page is hidden;
//     the target leaving the screen / disappearing hides the overlay; the loop
//     is cancelled on unmount (StrictMode-safe — cleanup cancels the RAF).

export interface CharacterAnchorState {
  visible: boolean;
  placement: AnchorPlacement;
  onScreen: boolean;
}

const HIDDEN: CharacterAnchorState = { visible: false, placement: "top", onScreen: false };

/** HUD zones the card avoids (top-left world status, bottom-left character HUD). */
function readExclusionRects(): Rect[] {
  if (typeof document === "undefined") return [];
  const rects: Rect[] = [];
  for (const sel of [".wx-hud-tl", ".wx-hud-bl"]) {
    const el = document.querySelector(sel);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      rects.push({ x: r.x, y: r.y, width: r.width, height: r.height });
    }
  }
  return rects;
}

export function useCharacterAnchor(
  characterId: string | null,
  ref: RefObject<HTMLElement | null>,
  markerRef?: RefObject<HTMLElement | null>,
): CharacterAnchorState {
  const [state, setState] = useState<CharacterAnchorState>(HIDDEN);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    if (!characterId) {
      if (stateRef.current !== HIDDEN) setState(HIDDEN);
      return;
    }

    let raf = 0;
    let lastX = Number.NaN;
    let lastY = Number.NaN;
    let lastEl: HTMLElement | null = null;
    let lastPlacement: AnchorPlacement | null = null;

    const commit = (next: CharacterAnchorState) => {
      const cur = stateRef.current;
      if (
        cur.visible !== next.visible ||
        cur.placement !== next.placement ||
        cur.onScreen !== next.onScreen
      ) {
        setState(next);
      }
    };

    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (typeof document !== "undefined" && document.hidden) return;

      const el = ref.current;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const pos = readCharacterScreenPosition(characterId, vw, vh);

      const marker = markerRef?.current;
      if (!pos || !pos.onScreen) {
        if (el) el.style.visibility = "hidden";
        if (marker) marker.style.visibility = "hidden";
        commit({ visible: false, placement: lastPlacement ?? "top", onScreen: pos?.onScreen ?? false });
        return;
      }

      // Selection marker: a flat ring centred on the character's FEET (foot
      // point), not the body — so it reads as a ground ring, not a box around
      // the character. Same RAF loop (no 2nd RAF).
      if (marker) {
        const m = marker.getBoundingClientRect();
        const mw = m.width > 0 ? m.width : 0;
        const mh = m.height > 0 ? m.height : 0;
        marker.style.transform = `translate3d(${Math.round(pos.footX - mw / 2)}px, ${Math.round(pos.footY - mh / 2)}px, 0)`;
        marker.style.visibility = "visible";
      }

      // Sub-pixel move with an unchanged target AND the SAME card element →
      // nothing to do. When the card element first appears (e.g. the [F] prompt
      // mounts only once the player is near and standing still), `el` changes
      // from null → element, so we must NOT early-return — otherwise the prompt
      // would never get positioned and would stay hidden.
      if (
        el === lastEl &&
        Math.abs(pos.anchorX - lastX) < 1 &&
        Math.abs(pos.anchorY - lastY) < 1
      ) {
        return;
      }
      lastX = pos.anchorX;
      lastY = pos.anchorY;
      lastEl = el;

      const measured = el?.getBoundingClientRect();
      const cardWidth = measured && measured.width > 0 ? measured.width : 240;
      const cardHeight = measured && measured.height > 0 ? measured.height : 120;

      const placed = calculateAnchorPlacement({
        anchorX: pos.anchorX,
        anchorY: pos.anchorY,
        cardWidth,
        cardHeight,
        viewportWidth: vw,
        viewportHeight: vh,
        exclusionRects: readExclusionRects(),
        previousPlacement: lastPlacement,
      });
      lastPlacement = placed.placement;

      if (el) {
        el.style.transform = `translate3d(${Math.round(placed.x)}px, ${Math.round(placed.y)}px, 0)`;
        el.style.visibility = "visible";
      }
      commit({ visible: true, placement: placed.placement, onScreen: true });
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
    };
  }, [characterId, ref, markerRef]);

  return state;
}
