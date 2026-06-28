import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { segmentGraphemes, useTypewriter } from "../useTypewriter";

describe("segmentGraphemes", () => {
  it("splits ASCII into characters", () => {
    expect(segmentGraphemes("abc")).toEqual(["a", "b", "c"]);
  });
  it("keeps emoji / surrogate pairs intact", () => {
    expect(segmentGraphemes("a👍b")).toEqual(["a", "👍", "b"]);
  });
  it("handles empty", () => {
    expect(segmentGraphemes("")).toEqual([]);
  });
});

describe("useTypewriter", () => {
  afterEach(() => vi.useRealTimers());

  it("reveals text over time and can be completed early", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useTypewriter("hello", { speed: "normal" }));
    expect(result.current.shown).toBe("");
    expect(result.current.isComplete).toBe(false);
    act(() => vi.advanceTimersByTime(28 * 2));
    expect(result.current.shown.length).toBeGreaterThanOrEqual(1);
    expect(result.current.isComplete).toBe(false);
    act(() => result.current.complete());
    expect(result.current.shown).toBe("hello");
    expect(result.current.isComplete).toBe(true);
  });

  it("instant speed shows everything immediately", () => {
    const { result } = renderHook(() => useTypewriter("hello", { speed: "instant" }));
    expect(result.current.shown).toBe("hello");
    expect(result.current.isComplete).toBe(true);
  });

  it("reduced motion shows everything immediately", () => {
    const { result } = renderHook(() => useTypewriter("hello", { speed: "normal", reducedMotion: true }));
    expect(result.current.shown).toBe("hello");
    expect(result.current.isComplete).toBe(true);
  });

  it("restarts when the text changes", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ text }) => useTypewriter(text, { speed: "normal" }), {
      initialProps: { text: "hello" },
    });
    act(() => result.current.complete());
    expect(result.current.isComplete).toBe(true);
    rerender({ text: "world" });
    expect(result.current.shown).toBe("");
    expect(result.current.isComplete).toBe(false);
  });

  it("empty text is immediately complete", () => {
    const { result } = renderHook(() => useTypewriter("", { speed: "normal" }));
    expect(result.current.isComplete).toBe(true);
  });
});
