// test/relationship-core.test.ts
// WX-REL-REQ-002 / WX-REL-AC-002 — 纯规则：数值映射 + 每日封顶 + 标签状态机 + 影响面函数。
// 零 IO、零 LLM、零挂钟、零随机 — 全部表驱动断言。

import { describe, it, expect } from "vitest";
import {
  resolveRelationshipDelta,
  applyDailyCap,
  clampAffinity,
  clampFamiliarity,
  resolveRelationshipLabel,
  dialogueAcceptModifier,
  priceModifier,
  cooldownModifier,
  DAILY_AFFINITY_CAP,
  DAILY_FAMILIARITY_CAP,
} from "../server/src/core/relationship.js";

describe("resolveRelationshipDelta — 事件类型 → delta 表驱动", () => {
  const cases: Array<[string, string | undefined, { affinity: number; familiarity: number }]> = [
    ["dialogue", "complete", { affinity: 2, familiarity: 1 }],
    ["dialogue", "turn", { affinity: 0, familiarity: 0 }],
    ["dialogue", undefined, { affinity: 0, familiarity: 0 }],
    ["combat_attack", undefined, { affinity: -40, familiarity: 2 }],
    ["npc_goods_sold", undefined, { affinity: 1, familiarity: 0 }],
    ["npc_goods_bought", undefined, { affinity: 1, familiarity: 0 }],
    ["reconciliation", undefined, { affinity: 20, familiarity: 1 }],
    ["movement", undefined, { affinity: 0, familiarity: 0 }],
    ["unknown_type", undefined, { affinity: 0, familiarity: 0 }],
  ];

  for (const [eventType, phase, expected] of cases) {
    it(`${eventType}${phase ? `(phase=${phase})` : ""} → ${JSON.stringify(expected)}`, () => {
      expect(resolveRelationshipDelta(eventType, phase)).toEqual(expected);
    });
  }
});

describe("applyDailyCap — 每对每日正向累积封顶", () => {
  it("used=5, delta=2, cap=6 → 应用 1（钳到封顶）", () => {
    expect(applyDailyCap(5, 2, 6)).toBe(1);
  });

  it("used=6, delta=2, cap=6 → 应用 0（已达封顶）", () => {
    expect(applyDailyCap(6, 2, 6)).toBe(0);
  });

  it("used=0, delta=2, cap=6 → 应用 2（未触顶原样通过）", () => {
    expect(applyDailyCap(0, 2, 6)).toBe(2);
  });

  it("负值 delta 不受封顶约束，原样通过", () => {
    expect(applyDailyCap(6, -40, 6)).toBe(-40);
  });

  it("DAILY_AFFINITY_CAP=6 / DAILY_FAMILIARITY_CAP=3 常量符合方案", () => {
    expect(DAILY_AFFINITY_CAP).toBe(6);
    expect(DAILY_FAMILIARITY_CAP).toBe(3);
  });
});

describe("clampAffinity / clampFamiliarity", () => {
  it("clampAffinity 钳制到 [-100,100] 整数", () => {
    expect(clampAffinity(150)).toBe(100);
    expect(clampAffinity(-150)).toBe(-100);
    expect(clampAffinity(12.9)).toBe(12);
  });

  it("clampFamiliarity 钳制到 [0,100] 且只增（不低于 previous）", () => {
    expect(clampFamiliarity(150)).toBe(100);
    expect(clampFamiliarity(-10)).toBe(0);
    expect(clampFamiliarity(5, 20)).toBe(20); // 传入更小值也不倒退
    expect(clampFamiliarity(25, 20)).toBe(25);
  });
});

describe("resolveRelationshipLabel — 标签状态机阈值表驱动", () => {
  it("familiarity=10 → 仍陌生人（含端点不算熟人）", () => {
    const label = resolveRelationshipLabel({ current: "陌生人", affinity: 0, familiarity: 10, isFixed: false });
    expect(label).toBe("陌生人");
  });

  it("familiarity=11 → 熟人", () => {
    const label = resolveRelationshipLabel({ current: "陌生人", affinity: 0, familiarity: 11, isFixed: false });
    expect(label).toBe("熟人");
  });

  it("affinity=40（含端点）→ 仍熟人（不算朋友）", () => {
    const label = resolveRelationshipLabel({ current: "熟人", affinity: 40, familiarity: 20, isFixed: false });
    expect(label).toBe("熟人");
  });

  it("affinity=41 且 familiarity>10 → 朋友", () => {
    const label = resolveRelationshipLabel({ current: "熟人", affinity: 41, familiarity: 20, isFixed: false });
    expect(label).toBe("朋友");
  });

  it("双向 affinity>=75 且 familiarity>=30 → 恋人", () => {
    const label = resolveRelationshipLabel({
      current: "朋友",
      affinity: 75,
      familiarity: 30,
      isFixed: false,
      mutualAffinity: 75,
    });
    expect(label).toBe("恋人");
  });

  it("单向 affinity=75 但 mutualAffinity 不足 → 不是恋人（仍朋友）", () => {
    const label = resolveRelationshipLabel({
      current: "朋友",
      affinity: 75,
      familiarity: 30,
      isFixed: false,
      mutualAffinity: 50,
    });
    expect(label).toBe("朋友");
  });

  it("mutualAffinity 缺省 → 不判定恋人", () => {
    const label = resolveRelationshipLabel({ current: "朋友", affinity: 90, familiarity: 90, isFixed: false });
    expect(label).toBe("朋友");
  });

  it("任意状态 affinity<=-50 → 仇人（覆盖已是朋友/恋人的降级路径）", () => {
    expect(
      resolveRelationshipLabel({ current: "朋友", affinity: -50, familiarity: 50, isFixed: false }),
    ).toBe("仇人");
    expect(
      resolveRelationshipLabel({
        current: "恋人",
        affinity: -60,
        familiarity: 90,
        isFixed: false,
        mutualAffinity: 90,
      }),
    ).toBe("仇人");
  });

  it("仇人 + 和解 delta(+20) 应用后按新 affinity 重新过状态机 → 回熟人", () => {
    // 仇人起点 affinity=-50；应用一次 reconciliation delta(+20) → -30，familiarity 假设已 >10。
    const nextAffinity = -50 + 20;
    const label = resolveRelationshipLabel({
      current: "仇人",
      affinity: nextAffinity,
      familiarity: 15,
      isFixed: false,
    });
    expect(label).toBe("熟人");
  });

  it("isFixed=true → 恒等于 current，不随数值变化", () => {
    const label = resolveRelationshipLabel({
      current: "superior",
      affinity: -80,
      familiarity: 99,
      isFixed: true,
      mutualAffinity: 99,
    });
    expect(label).toBe("superior");
  });
});

describe("dialogueAcceptModifier / priceModifier — 影响面纯函数", () => {
  it("dialogueAcceptModifier: 朋友+0.15 / 仇人-0.6 / 恋人+0.25 / 其余0", () => {
    expect(dialogueAcceptModifier("朋友")).toBeCloseTo(0.15);
    expect(dialogueAcceptModifier("仇人")).toBeCloseTo(-0.6);
    expect(dialogueAcceptModifier("恋人")).toBeCloseTo(0.25);
    expect(dialogueAcceptModifier("陌生人")).toBe(0);
    expect(dialogueAcceptModifier("熟人")).toBe(0);
    expect(dialogueAcceptModifier("superior")).toBe(0);
  });

  it("priceModifier: 仇人+0.3 / 其余0", () => {
    expect(priceModifier("仇人")).toBeCloseTo(0.3);
    expect(priceModifier("朋友")).toBe(0);
    expect(priceModifier("陌生人")).toBe(0);
    expect(priceModifier("恋人")).toBe(0);
  });
});

describe("cooldownModifier — WX-REL-AC-007a：对话冷却按关系标签的乘数纯函数", () => {
  it("朋友/恋人 → 0.5（冷却减半，更容易重新搭话）", () => {
    expect(cooldownModifier("朋友")).toBeCloseTo(0.5);
    expect(cooldownModifier("恋人")).toBeCloseTo(0.5);
  });

  it("仇人 → 1.5（冷却拉长，更少主动碰面）", () => {
    expect(cooldownModifier("仇人")).toBeCloseTo(1.5);
  });

  it("陌生人/熟人/出生固定标签（任意字符串）→ 1.0（不变，向后兼容默认值）", () => {
    expect(cooldownModifier("陌生人")).toBe(1.0);
    expect(cooldownModifier("熟人")).toBe(1.0);
    expect(cooldownModifier("superior")).toBe(1.0);
    expect(cooldownModifier("subordinate")).toBe(1.0);
    expect(cooldownModifier("family")).toBe(1.0);
  });
});
