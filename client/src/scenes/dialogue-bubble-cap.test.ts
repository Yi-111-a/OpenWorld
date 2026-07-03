import { describe, it, expect } from "vitest";
import {
  countVisibleBubbles,
  shouldDeferDialogueTurn,
  MAX_CONCURRENT_DIALOGUE_BUBBLES,
  type BubbleVisible,
} from "./dialogue-bubble-cap";

// WX-UX-REQ-005（WX-UX-AC-005b/c）/ WX-UX-TEST-005 —— 同屏对话气泡并发上限纯函数。

function bubble(visible: boolean): BubbleVisible {
  return { isBubbleVisible: () => visible };
}

describe("countVisibleBubbles", () => {
  it("5 个精灵中 3 个可见气泡 → 返回 3", () => {
    const sprites = [bubble(true), bubble(false), bubble(true), bubble(true), bubble(false)];
    expect(countVisibleBubbles(sprites)).toBe(3);
  });

  it("边界：全部不可见 → 0", () => {
    expect(countVisibleBubbles([bubble(false), bubble(false)])).toBe(0);
  });

  it("边界：全部可见 → 等于数量", () => {
    expect(countVisibleBubbles([bubble(true), bubble(true), bubble(true)])).toBe(3);
  });

  it("空集合 → 0", () => {
    expect(countVisibleBubbles([])).toBe(0);
  });
});

describe("shouldDeferDialogueTurn", () => {
  it("默认上限常量为 4", () => {
    expect(MAX_CONCURRENT_DIALOGUE_BUBBLES).toBe(4);
  });

  it("visibleCount < cap → 不延后", () => {
    expect(shouldDeferDialogueTurn(0, 4)).toBe(false);
    expect(shouldDeferDialogueTurn(3, 4)).toBe(false);
  });

  it("visibleCount === cap → 延后（边界）", () => {
    expect(shouldDeferDialogueTurn(4, 4)).toBe(true);
  });

  it("visibleCount > cap → 延后", () => {
    expect(shouldDeferDialogueTurn(5, 4)).toBe(true);
  });

  it("省略 cap 参数时使用默认常量", () => {
    expect(shouldDeferDialogueTurn(3)).toBe(false);
    expect(shouldDeferDialogueTurn(4)).toBe(true);
  });
});
