import { describe, it, expect, beforeEach } from "vitest";
import {
  readFollowedCharId,
  writeFollowedCharId,
  shouldSwitchMapForFollow,
  shouldEscCancelFollow,
} from "./follow-state";

// WX-UX-REQ-007（WX-UX-AC-007a/b）/ WX-UX-TEST-007 —— 跟拍跨图状态持久化 + 换图判定纯函数。

describe("readFollowedCharId / writeFollowedCharId", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it("写后读一致", () => {
    writeFollowedCharId("npc_3");
    expect(readFollowedCharId()).toBe("npc_3");
  });

  it("清空（写 null）后读为 null", () => {
    writeFollowedCharId("npc_3");
    writeFollowedCharId(null);
    expect(readFollowedCharId()).toBeNull();
  });

  it("未设置时读为 null", () => {
    expect(readFollowedCharId()).toBeNull();
  });

  it("sessionStorage 抛异常时静默降级（不抛出）", () => {
    const original = window.sessionStorage;
    Object.defineProperty(window, "sessionStorage", {
      configurable: true,
      get() {
        throw new Error("sessionStorage unavailable");
      },
    });
    try {
      expect(() => writeFollowedCharId("npc_3")).not.toThrow();
      expect(() => readFollowedCharId()).not.toThrow();
      expect(readFollowedCharId()).toBeNull();
    } finally {
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        value: original,
      });
    }
  });
});

describe("shouldSwitchMapForFollow", () => {
  it("多图 + 不同 mapId → true", () => {
    expect(shouldSwitchMapForFollow("map_b", "map_a", true)).toBe(true);
  });

  it("多图 + 相同 mapId → false", () => {
    expect(shouldSwitchMapForFollow("map_a", "map_a", true)).toBe(false);
  });

  it("单图世界 → 恒 false（即使 mapId 名义上不同）", () => {
    expect(shouldSwitchMapForFollow("map_b", "map_a", false)).toBe(false);
    expect(shouldSwitchMapForFollow(null, null, false)).toBe(false);
  });

  it("被跟拍角色 mapId 未知（null/undefined）→ false（不误触发）", () => {
    expect(shouldSwitchMapForFollow(null, "map_a", true)).toBe(false);
    expect(shouldSwitchMapForFollow(undefined, "map_a", true)).toBe(false);
  });

  it("激活图为 null（尚未初始化）+ 已知目标图 → true（需要切到目标图）", () => {
    expect(shouldSwitchMapForFollow("map_b", null, true)).toBe(true);
  });
});

describe("shouldEscCancelFollow（WX-UX-AC-007d）", () => {
  it("跟拍中 + 无阻塞层 → true（取消跟拍）", () => {
    expect(shouldEscCancelFollow(true, false)).toBe(true);
  });

  it("跟拍中 + 有阻塞层（模态/抽屉打开）→ false（让位给更高优先级消费者）", () => {
    expect(shouldEscCancelFollow(true, true)).toBe(false);
  });

  it("未跟拍 → 恒 false（无论是否有阻塞层）", () => {
    expect(shouldEscCancelFollow(false, false)).toBe(false);
    expect(shouldEscCancelFollow(false, true)).toBe(false);
  });
});
