import { describe, it, expect, vi, afterEach } from "vitest";
import { StrictMode, createRef, useRef } from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { useCharacterAnchor } from "../useCharacterAnchor";

afterEach(() => {
  delete (window as unknown as { __WX_SCENE__?: unknown }).__WX_SCENE__;
});

function setScene(pos: { clickX: number; clickY: number; screenX: number; screenY: number }) {
  (window as unknown as { __WX_SCENE__?: unknown }).__WX_SCENE__ = {
    getCharacters: () => [{ id: "npc1", name: "n", worldX: 100, worldY: 100, ...pos }],
  };
}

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

  it("positions a card element that appears AFTER the character is already stationary", async () => {
    // Regression: the [F] prompt mounts only once the player is near + standing
    // still, so the card ref goes null → element with no anchor movement. The
    // RAF must still position + show it (not skip via the sub-pixel optimization).
    setScene({ clickX: 400, clickY: 300, screenX: 400, screenY: 340 });
    const ref = { current: null as HTMLDivElement | null };
    renderHook(() => useCharacterAnchor("npc1", ref));

    // Let a few RAF frames run while the card ref is still null.
    await new Promise((r) => setTimeout(r, 40));

    const el = document.createElement("div");
    el.style.visibility = "hidden";
    document.body.appendChild(el);
    ref.current = el; // the prompt appears now (no anchor movement)

    await waitFor(() => expect(el.style.visibility).toBe("visible"));
    expect(el.style.transform).toContain("translate3d");
    el.remove();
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
