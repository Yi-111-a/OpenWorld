import { describe, it, expect } from "vitest";
import { setIconElementEmoji, isIconElementVisible } from "./character-label-dom";

// WX-UX-REQ-005（WX-UX-AC-005a）/ WX-UX-REQ-006（WX-UX-AC-006b/c）/ WX-UX-TEST-005 / WX-UX-TEST-006
// —— CharacterSprite 的头顶名牌图标（心情/动作）纯 DOM 逻辑，抽出后可在 jsdom 下测试而不必
// 导入 "phaser"（该包在 jsdom 下会在模块加载期触发 canvas 特性探测并抛错，与本逻辑无关）。
// CharacterSprite.setActionIcon/setEmotionIcon 是这两个函数的薄封装，行为完全一致。

describe("setIconElementEmoji / isIconElementVisible", () => {
  it("设置非空 emoji → 文本内容与 display:inline-block", () => {
    const el = document.createElement("span");
    setIconElementEmoji(el, "😊");
    expect(el.textContent).toBe("😊");
    expect(el.style.display).toBe("inline-block");
    expect(isIconElementVisible(el)).toBe(true);
  });

  it("设置空串 → display:none（隐藏）", () => {
    const el = document.createElement("span");
    setIconElementEmoji(el, "😊");
    setIconElementEmoji(el, "");
    expect(el.style.display).toBe("none");
    expect(isIconElementVisible(el)).toBe(false);
  });

  it("null 元素不抛异常（元素尚未创建时的防御）", () => {
    expect(() => setIconElementEmoji(null, "😊")).not.toThrow();
    expect(isIconElementVisible(null)).toBe(false);
  });

  it("两个独立元素（心情/动作图标）互不覆盖对方内容", () => {
    const actionEl = document.createElement("span");
    const emotionEl = document.createElement("span");
    setIconElementEmoji(actionEl, "🍳");
    setIconElementEmoji(emotionEl, "😊");
    expect(actionEl.textContent).toBe("🍳");
    expect(emotionEl.textContent).toBe("😊");
    setIconElementEmoji(emotionEl, "");
    expect(actionEl.textContent).toBe("🍳"); // 未受影响
    expect(isIconElementVisible(actionEl)).toBe(true);
    expect(isIconElementVisible(emotionEl)).toBe(false);
  });

  // WX-ACT-REQ-003（WX-ACT-AC-003c, spec/028）：三个独立槽位（动作/心情/计划活动）互不覆盖。
  it("三个独立元素（动作/心情/计划活动图标）互不覆盖对方内容", () => {
    const actionEl = document.createElement("span");
    const emotionEl = document.createElement("span");
    const activityEl = document.createElement("span");
    setIconElementEmoji(actionEl, "🍳");
    setIconElementEmoji(emotionEl, "😊");
    setIconElementEmoji(activityEl, "🍶");
    expect(actionEl.textContent).toBe("🍳");
    expect(emotionEl.textContent).toBe("😊");
    expect(activityEl.textContent).toBe("🍶");
    setIconElementEmoji(activityEl, "");
    expect(actionEl.textContent).toBe("🍳"); // 未受影响
    expect(emotionEl.textContent).toBe("😊"); // 未受影响
    expect(isIconElementVisible(activityEl)).toBe(false);
  });
});
