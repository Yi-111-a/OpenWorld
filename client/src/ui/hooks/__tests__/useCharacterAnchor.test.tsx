import { describe, it, expect, vi, afterEach } from "vitest";
import { StrictMode, createRef, useRef } from "react";
import { renderHook } from "@testing-library/react";
import { useCharacterAnchor } from "../useCharacterAnchor";

afterEach(() => {
  delete (window as unknown as { __WX_SCENE__?: unknown }).__WX_SCENE__;
});

describe("useCharacterAnchor", () => {
  it("is hidden when no character is selected", () => {
    const ref = createRef<HTMLDivElement>();
    const { result } = renderHook(() => useCharacterAnchor(null, ref));
    expect(result.current.visible).toBe(false);
  });

  it("does not throw and cancels its RAF on unmount with a selection", () => {
    const cancel = vi.spyOn(window, "cancelAnimationFrame");
    const { unmount } = renderHook(() => {
      const ref = useRef<HTMLDivElement>(null);
      return useCharacterAnchor("npc1", ref);
    });
    expect(() => unmount()).not.toThrow();
    expect(cancel).toHaveBeenCalled();
    cancel.mockRestore();
  });

  it("survives StrictMode double-mount without throwing", () => {
    expect(() =>
      renderHook(
        () => {
          const ref = useRef<HTMLDivElement>(null);
          return useCharacterAnchor("npc1", ref);
        },
        { wrapper: ({ children }) => <StrictMode>{children}</StrictMode> },
      ),
    ).not.toThrow();
  });
});
