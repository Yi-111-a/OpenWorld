import { describe, it, expect } from "vitest";
import {
  resolveReputationDelta,
  clampReputation,
  reputationTier,
  reputationLabel,
  adjustUnitPrice,
  isWary,
  REPUTATION_MIN,
  REPUTATION_MAX,
} from "../server/src/core/reputation.js";

// WX-REP-REQ-001 / WX-REP-AC-001（纯规则）——
// 声望 delta 映射、钳制、层级、调价的确定性与边界。纯函数、无 IO、无 LLM。

describe("resolveReputationDelta（事件类型 → delta，不经 LLM）", () => {
  it("正向来源逐值精确", () => {
    expect(resolveReputationDelta("quest_completed")).toBe(15);
    expect(resolveReputationDelta("npc_goods_sold")).toBe(3);
    expect(resolveReputationDelta("npc_goods_bought")).toBe(1);
  });

  it("无关/未来负向来源 → 0（本期不接线）", () => {
    expect(resolveReputationDelta("dialogue")).toBe(0);
    expect(resolveReputationDelta("movement")).toBe(0);
    expect(resolveReputationDelta("quest_accepted")).toBe(0);
    expect(resolveReputationDelta("anything_else")).toBe(0);
  });

  it("确定性：同输入逐值一致", () => {
    expect(resolveReputationDelta("quest_completed")).toBe(resolveReputationDelta("quest_completed"));
  });
});

describe("clampReputation（钳于 [-100,100]、取整）", () => {
  it("超界被钳", () => {
    expect(clampReputation(120)).toBe(REPUTATION_MAX);
    expect(clampReputation(-130)).toBe(REPUTATION_MIN);
    expect(clampReputation(100)).toBe(100);
    expect(clampReputation(-100)).toBe(-100);
  });

  it("小数向零截断为整数", () => {
    expect(clampReputation(3.7)).toBe(3);
    expect(clampReputation(-3.7)).toBe(-3);
    expect(clampReputation(0)).toBe(0);
  });
});

describe("reputationTier / reputationLabel（阈值 ±25）", () => {
  it("阈值边界精确", () => {
    expect(reputationTier(25)).toBe("friendly");
    expect(reputationTier(24)).toBe("neutral");
    expect(reputationTier(0)).toBe("neutral");
    expect(reputationTier(-24)).toBe("neutral");
    expect(reputationTier(-25)).toBe("wary");
  });

  it("标签固定中文", () => {
    expect(reputationLabel("friendly")).toBe("友好");
    expect(reputationLabel("neutral")).toBe("中立");
    expect(reputationLabel("wary")).toBe("戒备");
  });

  it("isWary 与层级一致", () => {
    expect(isWary(-25)).toBe(true);
    expect(isWary(-24)).toBe(false);
    expect(isWary(0)).toBe(false);
  });
});

describe("adjustUnitPrice（声望调价，有界、整数、≥1）", () => {
  it("score=0 → 恒等于基准价（Phase 3 行为逐字不变）", () => {
    for (const base of [1, 2, 5, 10, 37, 100]) {
      expect(adjustUnitPrice(base, 0)).toBe(base);
    }
  });

  it("friendly（≥25）打折：base≥2 时严格更低", () => {
    expect(adjustUnitPrice(10, 25)).toBe(9); // factor 0.9
    expect(adjustUnitPrice(10, 40)).toBeLessThan(10);
    expect(adjustUnitPrice(100, 25)).toBe(90);
  });

  it("wary（≤-25）加价", () => {
    expect(adjustUnitPrice(10, -25)).toBe(11); // factor 1.1
    expect(adjustUnitPrice(10, -40)).toBeGreaterThan(10);
    expect(adjustUnitPrice(100, -25)).toBe(110);
  });

  it("有界于 [0.6,1.4]×base，且 ≥1", () => {
    expect(adjustUnitPrice(100, 100)).toBe(60); // factor 钳到 0.6
    expect(adjustUnitPrice(100, -100)).toBe(140); // factor 钳到 1.4
    expect(adjustUnitPrice(1, 100)).toBe(1); // 最低 1
  });

  it("对固定基准价随 score 单调不增", () => {
    const base = 100;
    let prev = adjustUnitPrice(base, -100);
    for (let s = -99; s <= 100; s++) {
      const cur = adjustUnitPrice(base, s);
      expect(cur).toBeLessThanOrEqual(prev);
      prev = cur;
    }
  });
});
