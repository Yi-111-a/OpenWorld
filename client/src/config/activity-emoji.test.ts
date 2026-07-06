import { describe, it, expect } from "vitest";
import { activityToEmoji, ACTIVITY_EMOJI } from "./activity-emoji";

// WX-ACT-REQ-003（WX-ACT-AC-003b, spec/028）—— 计划活动表情符号映射：
// spec/028 §1 文案表逐值断言（含 WX-PLAN-REQ-016 新增的「为心事奔忙」）；未知/空文案兜底空串。

describe("activityToEmoji", () => {
  it("7 类已知活动文案均映射到对应表情", () => {
    expect(activityToEmoji("卖酒中")).toBe("🍶");
    expect(activityToEmoji("忙着干活")).toBe("🔨");
    expect(activityToEmoji("张罗生意")).toBe("🛒");
    expect(activityToEmoji("闲逛")).toBe("🚶");
    expect(activityToEmoji("歇着呢")).toBe("😴");
    expect(activityToEmoji("吃饭中")).toBe("🍚");
    expect(activityToEmoji("为心事奔忙")).toBe("🎯");
  });

  it("未知/空/null/undefined 文案兜底空串", () => {
    expect(activityToEmoji("")).toBe("");
    expect(activityToEmoji(null)).toBe("");
    expect(activityToEmoji(undefined)).toBe("");
    expect(activityToEmoji("不存在的活动")).toBe("");
  });

  it("映射表恰好 7 项", () => {
    expect(Object.keys(ACTIVITY_EMOJI)).toHaveLength(7);
  });
});
