import { describe, it, expect } from "vitest";
import { emotionToEmoji, EMOTION_EMOJI } from "./emotion-emoji";

// WX-UX-REQ-006（WX-UX-AC-006a）/ WX-UX-TEST-006 —— 心情表情符号映射：
// spec/024 §2 表格逐值断言；「平静」与未知标签均不显示（空串）。

describe("emotionToEmoji", () => {
  it("9 类已知标签中，8 类非「平静」映射到对应表情", () => {
    expect(emotionToEmoji("兴奋")).toBe("😆");
    expect(emotionToEmoji("满足")).toBe("😊");
    expect(emotionToEmoji("安宁")).toBe("🙂");
    expect(emotionToEmoji("愤怒")).toBe("😠");
    expect(emotionToEmoji("紧张")).toBe("😰");
    expect(emotionToEmoji("沮丧")).toBe("😞");
    expect(emotionToEmoji("悲伤")).toBe("😢");
    expect(emotionToEmoji("无聊")).toBe("😑");
  });

  it("「平静」不显示（空串）", () => {
    expect(emotionToEmoji("平静")).toBe("");
  });

  it("未知标签兜底空串", () => {
    expect(emotionToEmoji("neutral")).toBe("");
    expect(emotionToEmoji("")).toBe("");
    expect(emotionToEmoji("不存在的标签")).toBe("");
  });

  it("映射表恰好 8 项（不含「平静」）", () => {
    expect(Object.keys(EMOTION_EMOJI)).toHaveLength(8);
    expect(EMOTION_EMOJI["平静"]).toBeUndefined();
  });
});
