// test/trait-library.test.ts
// WX-TRAIT-REQ-001 / WX-TRAIT-TEST-001 — 性格特质(Trait) 确定性库：纯函数级测试。
// 零 IO、零 LLM、零挂钟、零随机 — 覆盖 AC-001a/b/c。

import { describe, it, expect } from "vitest";
import {
  TRAIT_LIBRARY,
  traitFallbackLines,
  traitsFor,
  pickTraitFallbackLine,
  fnv1aHex,
  isKnownTraitId,
} from "../server/src/core/trait-library.js";

const KNOWN_TRAIT_IDS = new Set(TRAIT_LIBRARY.map((t) => t.id));

describe("TRAIT_LIBRARY：数据形状", () => {
  it("固定 10~14 个 trait", () => {
    expect(TRAIT_LIBRARY.length).toBeGreaterThanOrEqual(10);
    expect(TRAIT_LIBRARY.length).toBeLessThanOrEqual(14);
  });

  it("每个 trait 字段齐全非空，moodThresholdModifier 是数字且在合理小范围内", () => {
    for (const trait of TRAIT_LIBRARY) {
      expect(trait.id).toBeTruthy();
      expect(trait.name).toBeTruthy();
      expect(trait.description).toBeTruthy();
      expect(trait.dialogueToneHint).toBeTruthy();
      expect(typeof trait.moodThresholdModifier).toBe("number");
      expect(trait.moodThresholdModifier).toBeGreaterThanOrEqual(-10);
      expect(trait.moodThresholdModifier).toBeLessThanOrEqual(10);
      expect(Array.isArray(trait.match)).toBe(true);
      expect(trait.match.length).toBeGreaterThan(0);
    }
  });

  it("id 唯一，不重复", () => {
    const ids = TRAIT_LIBRARY.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("每个 trait 在 traitFallbackLines 中都有 2-3 句固定兜底句", () => {
    for (const trait of TRAIT_LIBRARY) {
      const lines = traitFallbackLines[trait.id];
      expect(Array.isArray(lines)).toBe(true);
      expect(lines.length).toBeGreaterThanOrEqual(2);
      expect(lines.length).toBeLessThanOrEqual(3);
      for (const line of lines) {
        expect(typeof line).toBe("string");
        expect(line.length).toBeGreaterThan(0);
      }
    }
  });
});

describe("fnv1aHex：纯函数确定性哈希", () => {
  it("同输入两次调用逐字符一致", () => {
    expect(fnv1aHex("trait-seed")).toBe(fnv1aHex("trait-seed"));
  });

  it("不同输入产生不同哈希（绝大多数情况下）", () => {
    expect(fnv1aHex("a")).not.toBe(fnv1aHex("b"));
  });
});

describe("traitsFor：纯函数级（WX-TRAIT-AC-001a/b/c）", () => {
  it("AC-001a：同一 (personality, motivation, seed) 两次调用结果逐字段一致", () => {
    const a = traitsFor("为人乐观开朗", "想开一家客栈", "seed-1");
    const b = traitsFor("为人乐观开朗", "想开一家客栈", "seed-1");
    expect(a).toEqual(b);
  });

  it("AC-001a：不同 seed 大概率产出不同结果（至少 5 组 seed，非全部相同）", () => {
    const personality = "性格普通，没有明显特征词";
    const motivation = "过好平淡的日子";
    const seeds = ["seed-a", "seed-b", "seed-c", "seed-d", "seed-e"];
    const results = seeds.map((s) => traitsFor(personality, motivation, s).join(","));
    const distinct = new Set(results);
    // 避免"哈希函数写反导致恒定输出"这类隐蔽 bug：5 组结果不应全部相同。
    expect(distinct.size).toBeGreaterThan(1);
  });

  it("AC-001b：关键词命中路径——personality 含'暴躁'关键词 → 结果包含 trait_irritable", () => {
    const result = traitsFor("这个人性格暴躁，动不动就发火", "赚钱养家", "seed-irritable");
    expect(result).toContain("trait_irritable");
  });

  it("AC-001b：关键词命中路径——motivation 含'热情'关键词 → 结果包含 trait_warm", () => {
    const result = traitsFor("普通人", "想热情地帮助街坊邻居", "seed-warm");
    expect(result).toContain("trait_warm");
  });

  it("AC-001b：多个关键词同时命中时，命中集合超过上限(3)会被确定性裁剪到 3 个", () => {
    // personality 同时含 乐观/暴躁/敏感/坚韧/多疑/热情 六个关键词，触发裁剪路径。
    const result = traitsFor(
      "乐观又暴躁，偶尔敏感，骨子里坚韧，对陌生人多疑，对朋友热情",
      "无特别动机",
      "seed-cap",
    );
    expect(result.length).toBeLessThanOrEqual(3);
    expect(result.length).toBeGreaterThan(0);
    for (const id of result) {
      expect(KNOWN_TRAIT_IDS.has(id)).toBe(true);
    }
  });

  it("AC-001c：兜底路径——personality/motivation 均不含任何已知关键词 → 仍返回非空数组（长度 1-2），值在库内", () => {
    const result = traitsFor("xyzzy plugh qwerty123", "foobar baz quux", "seed-fallback");
    expect(result.length).toBeGreaterThanOrEqual(1);
    expect(result.length).toBeLessThanOrEqual(2);
    for (const id of result) {
      expect(KNOWN_TRAIT_IDS.has(id)).toBe(true);
    }
  });

  it("AC-001c：兜底路径同样确定性——同输入两次调用一致", () => {
    const a = traitsFor("完全不含关键词的文本一", "完全不含关键词的动机一", "seed-fallback-2");
    const b = traitsFor("完全不含关键词的文本一", "完全不含关键词的动机一", "seed-fallback-2");
    expect(a).toEqual(b);
  });

  it("空字符串输入不抛错，走兜底路径返回非空数组", () => {
    const result = traitsFor("", "", "seed-empty");
    expect(result.length).toBeGreaterThanOrEqual(1);
    for (const id of result) {
      expect(KNOWN_TRAIT_IDS.has(id)).toBe(true);
    }
  });
});

describe("isKnownTraitId", () => {
  it("库内 id 返回 true，未知 id 返回 false", () => {
    expect(isKnownTraitId(TRAIT_LIBRARY[0].id)).toBe(true);
    expect(isKnownTraitId("trait_does_not_exist")).toBe(false);
  });
});

describe("pickTraitFallbackLine：确定性台词选取", () => {
  it("traits 为空/undefined → 返回 undefined", () => {
    expect(pickTraitFallbackLine("char_1", undefined, "seed")).toBeUndefined();
    expect(pickTraitFallbackLine("char_1", [], "seed")).toBeUndefined();
  });

  it("同一角色+同一 seed 两次调用结果一致（WX-TRAIT-AC-002c 的纯函数基础）", () => {
    const a = pickTraitFallbackLine("char_1", ["trait_optimistic"], "call-seed-1");
    const b = pickTraitFallbackLine("char_1", ["trait_optimistic"], "call-seed-1");
    expect(a).toBe(b);
    expect(a).toBeTruthy();
  });

  it("选中的句子确实来自该 trait 的 traitFallbackLines 池", () => {
    for (const trait of TRAIT_LIBRARY) {
      const line = pickTraitFallbackLine("char_x", [trait.id], "seed-check");
      expect(traitFallbackLines[trait.id]).toContain(line);
    }
  });

  it("不同角色 id 在同一 trait+同一 callSeed 下，选取可能不同（覆盖哈希确实吃 characterId）", () => {
    const picks = new Set<string>();
    for (let i = 0; i < 20; i++) {
      picks.add(pickTraitFallbackLine(`char_${i}`, ["trait_humorous"], "same-seed") as string);
    }
    // trait_humorous 池只有 3 句，20 个不同角色 id 应该能覆盖到不止 1 种选择。
    expect(picks.size).toBeGreaterThan(1);
  });
});
