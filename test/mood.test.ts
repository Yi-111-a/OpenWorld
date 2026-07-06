// test/mood.test.ts
// WX-MOOD-REQ-001 / WX-MOOD-AC-001a/b/c/d（spec/031 §4）—— moodOf 纯函数：由记忆的
// emotionalValence/emotionalIntensity/gameTick 聚合出 mood 值。零 IO、零 LLM、零挂钟/随机。
// WX-MOOD-REQ-002 / WX-MOOD-AC-002a —— effectiveThresholds 纯函数：阈值联动比例关系。

import { describe, it, expect } from "vitest";
import {
  moodOf,
  MOOD_BASELINE,
  MOOD_MIN,
  MOOD_MAX,
  effectiveThresholds,
  MINOR_THRESHOLD,
  MAJOR_THRESHOLD,
  EXTREME_THRESHOLD,
} from "../server/src/core/mood.js";
import type { MemoryEntry } from "../server/src/types/character.js";

/** 构造一条最小 MemoryEntry fixture；moodOf 只读 gameTick/emotionalValence/emotionalIntensity。 */
function makeMemory(overrides: Partial<MemoryEntry> & { gameTick: number }): MemoryEntry {
  return {
    id: `mem_${overrides.gameTick}_${Math.random()}`,
    characterId: "npc_1",
    type: "experience",
    content: "test memory",
    gameDay: 1,
    gameTick: overrides.gameTick,
    importance: 5,
    emotionalValence: 0,
    emotionalIntensity: 1,
    relatedCharacters: [],
    relatedLocation: "",
    relatedObjects: [],
    tags: [],
    decayFactor: 1.0,
    accessCount: 0,
    isLongTerm: false,
    ...overrides,
  } as MemoryEntry;
}

describe("moodOf — WX-MOOD-AC-001a：窗口内加权求和 / 窗口外完全排除", () => {
  it("单条窗口内记忆按线性年龄衰减权重计入，窗口外记忆完全不计入", () => {
    const currentTick = 200;
    const windowTicks = 100; // 对应 caller 算出的 MOOD_MEMORY_WINDOW_DAYS * ticksPerDay

    const inWindow = makeMemory({ gameTick: 150, emotionalValence: 1, emotionalIntensity: 4 });
    // age = 200 - 150 = 50; weight = 1 - 50/100 = 0.5; contribution = 1*4*0.5 = 2

    const outOfWindow = makeMemory({ gameTick: 50, emotionalValence: 1, emotionalIntensity: 10 });
    // age = 200 - 50 = 150 > windowTicks(100) → 完全排除

    const onlyInWindow = moodOf([inWindow], currentTick, windowTicks, 0);
    expect(onlyInWindow).toBe(MOOD_BASELINE + 2);

    const withOutOfWindowAdded = moodOf([inWindow, outOfWindow], currentTick, windowTicks, 0);
    // 结果应与只有 inWindow 时完全一致——outOfWindow 的贡献必须是 0，不是部分权重。
    expect(withOutOfWindowAdded).toBe(onlyInWindow);
  });

  it("多条窗口内记忆——按各自权重加权求和，逐一手算校验总和", () => {
    const currentTick = 100;
    const windowTicks = 100;

    const memories = [
      makeMemory({ gameTick: 100, emotionalValence: 1, emotionalIntensity: 6 }), // age=0,  w=1.0 → 6
      makeMemory({ gameTick: 80, emotionalValence: -1, emotionalIntensity: 5 }), // age=20, w=0.8 → -4
      makeMemory({ gameTick: 50, emotionalValence: 1, emotionalIntensity: 4 }), // age=50, w=0.5 → 2
      makeMemory({ gameTick: 0, emotionalValence: 1, emotionalIntensity: 100 }), // age=100, w=0 (边界=窗口内，权重恰好0)
    ];

    // 手算：6 + (-4) + 2 + 0 = 4；结果 = 50 + 4 = 54
    const expected = MOOD_BASELINE + (6 - 4 + 2 + 0);
    expect(moodOf(memories, currentTick, windowTicks, 0)).toBe(expected);
  });

  it("emotionalValence === 0 的记忆被排除（无方向性贡献）", () => {
    const currentTick = 100;
    const windowTicks = 100;
    const neutral = makeMemory({ gameTick: 90, emotionalValence: 0, emotionalIntensity: 9 });
    expect(moodOf([neutral], currentTick, windowTicks, 0)).toBe(MOOD_BASELINE);
  });
});

describe("moodOf — WX-MOOD-AC-001b：确定性（同入参两次调用结果一致）", () => {
  it("同一 memories/currentTick/windowTicks 两次调用产出完全相同的结果", () => {
    const currentTick = 300;
    const windowTicks = 192;
    const memories = [
      makeMemory({ gameTick: 280, emotionalValence: 1, emotionalIntensity: 3 }),
      makeMemory({ gameTick: 150, emotionalValence: -1, emotionalIntensity: 7 }),
      makeMemory({ gameTick: 299, emotionalValence: -1, emotionalIntensity: 2 }),
    ];

    const first = moodOf(memories, currentTick, windowTicks, 0);
    const second = moodOf(memories, currentTick, windowTicks, 0);
    expect(second).toBe(first);

    // 同一 windowTicks 显式重复调用第三次，进一步确认非隐藏随机/挂钟依赖。
    const third = moodOf([...memories], currentTick, windowTicks, 0);
    expect(third).toBe(first);
  });
});

describe("moodOf — WX-MOOD-AC-001c：钳制到 [MOOD_MIN, MOOD_MAX]", () => {
  it("大量强烈负面记忆 → 结果不低于 MOOD_MIN", () => {
    const currentTick = 100;
    const windowTicks = 100;
    const memories: MemoryEntry[] = [];
    for (let i = 0; i < 50; i++) {
      memories.push(
        makeMemory({ gameTick: 100 - i, emotionalValence: -1, emotionalIntensity: 10 }),
      );
    }
    const result = moodOf(memories, currentTick, windowTicks, 0);
    expect(result).toBe(MOOD_MIN);
    expect(result).toBeGreaterThanOrEqual(MOOD_MIN);
  });

  it("大量强烈正面记忆 → 结果不超过 MOOD_MAX", () => {
    const currentTick = 100;
    const windowTicks = 100;
    const memories: MemoryEntry[] = [];
    for (let i = 0; i < 50; i++) {
      memories.push(
        makeMemory({ gameTick: 100 - i, emotionalValence: 1, emotionalIntensity: 10 }),
      );
    }
    const result = moodOf(memories, currentTick, windowTicks, 0);
    expect(result).toBe(MOOD_MAX);
    expect(result).toBeLessThanOrEqual(MOOD_MAX);
  });
});

describe("moodOf — WX-MOOD-AC-001d：无相关记忆 → 返回 MOOD_BASELINE", () => {
  it("空数组 → MOOD_BASELINE", () => {
    expect(moodOf([], 100, 100, 0)).toBe(MOOD_BASELINE);
  });

  it("所有记忆均在窗口外 → MOOD_BASELINE", () => {
    const memories = [
      makeMemory({ gameTick: 0, emotionalValence: 1, emotionalIntensity: 8 }),
      makeMemory({ gameTick: 5, emotionalValence: -1, emotionalIntensity: 9 }),
    ];
    // currentTick 远大于窗口，两条记忆都超出 windowTicks。
    expect(moodOf(memories, 1000, 50, 0)).toBe(MOOD_BASELINE);
  });
});

describe("moodOf — thresholdModifierSum 参数透传但不影响 mood 数值", () => {
  it("相同 memories/currentTick/windowTicks，不同 thresholdModifierSum → 结果不变", () => {
    const currentTick = 100;
    const windowTicks = 100;
    const memories = [makeMemory({ gameTick: 90, emotionalValence: 1, emotionalIntensity: 5 })];

    const a = moodOf(memories, currentTick, windowTicks, 0);
    const b = moodOf(memories, currentTick, windowTicks, 999);
    const c = moodOf(memories, currentTick, windowTicks, -999);
    expect(a).toBe(b);
    expect(b).toBe(c);
  });
});

describe("effectiveThresholds — WX-MOOD-AC-002a", () => {
  it("thresholdModifierSum=0 → 返回 {35,20,5}（起点默认值）", () => {
    const t = effectiveThresholds(0);
    expect(t.minor).toBe(MINOR_THRESHOLD);
    expect(t.minor).toBe(35);
    expect(t.major).toBe(MAJOR_THRESHOLD);
    expect(t.major).toBe(20);
    expect(t.extreme).toBe(EXTREME_THRESHOLD);
    expect(t.extreme).toBe(5);
  });

  it("正偏移按比例联动（未触顶钳制）：minor 平移，major/extreme 随 minor*4/7、minor*1/7 联动", () => {
    const t = effectiveThresholds(5); // 35+5=40，未超 clamp 上限 50
    expect(t.minor).toBe(40);
    expect(t.major).toBeCloseTo((40 * 4) / 7, 10);
    expect(t.extreme).toBeCloseTo((40 * 1) / 7, 10);
  });

  it("负偏移按比例联动（未触底钳制）", () => {
    const t = effectiveThresholds(-10); // 35-10=25，未低于 clamp 下限 20
    expect(t.minor).toBe(25);
    expect(t.major).toBeCloseTo((25 * 4) / 7, 10);
    expect(t.extreme).toBeCloseTo((25 * 1) / 7, 10);
  });

  it("极端正偏移 → minor 钳制在安全区间上限 50，不超出", () => {
    const t = effectiveThresholds(1000);
    expect(t.minor).toBe(50);
    expect(t.major).toBeCloseTo((50 * 4) / 7, 10);
    expect(t.extreme).toBeCloseTo((50 * 1) / 7, 10);
  });

  it("极端负偏移 → minor 钳制在安全区间下限 20，不低于", () => {
    const t = effectiveThresholds(-1000);
    expect(t.minor).toBe(20);
    expect(t.major).toBeCloseTo((20 * 4) / 7, 10);
    expect(t.extreme).toBeCloseTo((20 * 1) / 7, 10);
  });

  it("major/extreme 恒为 minor 的固定比例（4/7、1/7），不独立偏移", () => {
    for (const sum of [-50, -10, 0, 3, 8, 200]) {
      const t = effectiveThresholds(sum);
      expect(t.major).toBeCloseTo((t.minor * 4) / 7, 10);
      expect(t.extreme).toBeCloseTo((t.minor * 1) / 7, 10);
    }
  });

  it("确定性：同一入参两次调用结果一致", () => {
    const a = effectiveThresholds(7);
    const b = effectiveThresholds(7);
    expect(a).toEqual(b);
  });
});
