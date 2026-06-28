import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DialogueTextSpeed } from "../../dialogue/dialogue-types";

// Grapheme-safe typewriter (Phase 4). One setTimeout scheduler (no RAF, no
// per-character DOM nodes); the rendered string is a single text node. Splits by
// grapheme (Intl.Segmenter when available, else code points) so emoji and
// combined characters are never cut. Restarts on text change; cancels on
// unmount; completes immediately when the page is hidden or reduced-motion.

const MS_PER_CHAR: Record<DialogueTextSpeed, number> = {
  slow: 55,
  normal: 28,
  fast: 14,
  instant: 0,
};

type SegmenterLike = new (
  locales?: string,
  options?: { granularity: "grapheme" },
) => { segment(input: string): Iterable<{ segment: string }> };

/** Split text into user-perceived characters (graphemes). */
export function segmentGraphemes(text: string): string[] {
  if (!text) return [];
  const SegmenterCtor = (Intl as unknown as { Segmenter?: SegmenterLike }).Segmenter;
  if (typeof SegmenterCtor === "function") {
    try {
      const seg = new SegmenterCtor(undefined, { granularity: "grapheme" });
      return Array.from(seg.segment(text), (s) => s.segment);
    } catch {
      /* fall through to code-point split */
    }
  }
  return Array.from(text); // code-point aware (surrogate pairs kept intact)
}

export interface TypewriterResult {
  shown: string;
  isComplete: boolean;
  /** Reveal the full text immediately (e.g. on click / Enter while typing). */
  complete: () => void;
}

export function useTypewriter(
  text: string,
  opts: { speed?: DialogueTextSpeed; reducedMotion?: boolean } = {},
): TypewriterResult {
  const graphemes = useMemo(() => segmentGraphemes(text), [text]);
  const total = graphemes.length;
  const instant = opts.reducedMotion || opts.speed === "instant";
  const msPerChar = MS_PER_CHAR[opts.speed ?? "normal"];

  const [count, setCount] = useState(instant ? total : 0);
  const timerRef = useRef<number | null>(null);
  const totalRef = useRef(total);
  totalRef.current = total;

  const clearTimer = () => {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const complete = useCallback(() => {
    clearTimer();
    setCount(totalRef.current);
  }, []);

  useEffect(() => {
    clearTimer();
    if (instant || total === 0) {
      setCount(total);
      return;
    }
    setCount(0);
    let i = 0;
    const step = () => {
      i += 1;
      setCount(i);
      timerRef.current = i < total ? window.setTimeout(step, msPerChar) : null;
    };
    timerRef.current = window.setTimeout(step, msPerChar);

    const onVisibility = () => {
      if (typeof document !== "undefined" && document.hidden) {
        clearTimer();
        setCount(totalRef.current);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [graphemes, msPerChar, instant, total]);

  const shown = useMemo(() => graphemes.slice(0, count).join(""), [graphemes, count]);
  return { shown, isComplete: count >= total, complete };
}
