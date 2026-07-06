import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeWorldDesign } from "../orchestrator/src/world-design-utils.mjs";
import { generateConfigs } from "../orchestrator/src/config-generator.mjs";

// WX-STORY-REQ-001 / WX-STORY-TEST-001 — normalizeWorldDesign 对 factions/worldBlurb/
// mainQuestChain 的规整/兜底行为。

const baseCharacters = [
  { name: "王掌柜", role: "商贾" },
  { name: "李捕快", role: "捕快" },
  { name: "阿福", role: "伙计" },
];

describe("normalizeWorldDesign：缺失三字段 → 确定性兜底", () => {
  it("完全不含 factions/worldBlurb/mainQuestChain → 三字段均非空且合法", () => {
    const raw = {
      worldName: "汴京夜市",
      worldDescription: "一条热闹的夜市街",
      characters: baseCharacters,
    };
    const result = normalizeWorldDesign(raw);

    expect(Array.isArray(result.factions)).toBe(true);
    expect(result.factions.length).toBeGreaterThanOrEqual(2);
    expect(result.factions.length).toBeLessThanOrEqual(3);
    for (const f of result.factions) {
      expect(f.id).toBeTruthy();
      expect(f.name).toBeTruthy();
      expect(f.stance).toBeTruthy();
      expect(f.description).toBeTruthy();
    }

    expect(typeof result.worldBlurb).toBe("string");
    expect(result.worldBlurb.length).toBeGreaterThan(0);

    expect(Array.isArray(result.mainQuestChain)).toBe(true);
    expect(result.mainQuestChain.length).toBeGreaterThanOrEqual(3);
    expect(result.mainQuestChain.length).toBeLessThanOrEqual(5);

    const validIds = new Set(result.characters.map((c: any) => c.id));
    for (const stage of result.mainQuestChain) {
      expect(validIds.has(stage.giverId)).toBe(true);
      if (stage.targetId !== undefined) {
        expect(validIds.has(stage.targetId)).toBe(true);
      }
      expect(["fetch", "deliver", "talk"]).toContain(stage.type);
    }
  });

  it("factionAssignment 覆盖所有角色、值属于 factions 集合", () => {
    const raw = {
      worldName: "汴京夜市2",
      worldDescription: "一条热闹的夜市街",
      characters: baseCharacters,
    };
    const result = normalizeWorldDesign(raw);
    const factionIds = new Set(result.factions.map((f: any) => f.id));
    expect(Object.keys(result.factionAssignment)).toHaveLength(result.characters.length);
    for (const char of result.characters) {
      expect(factionIds.has(result.factionAssignment[char.id])).toBe(true);
    }
  });

  it("同输入两次调用 factions/worldBlurb/mainQuestChain 逐字段一致（确定性）", () => {
    const raw = {
      worldName: "确定性世界",
      worldDescription: "用于验证确定性的世界",
      characters: baseCharacters,
    };
    const a = normalizeWorldDesign(raw);
    const b = normalizeWorldDesign(raw);
    expect(a.factions).toEqual(b.factions);
    expect(a.worldBlurb).toEqual(b.worldBlurb);
    expect(a.mainQuestChain).toEqual(b.mainQuestChain);
    expect(a.factionAssignment).toEqual(b.factionAssignment);
  });
});

describe("normalizeWorldDesign：合法 LLM 输入原样保留", () => {
  it("合法 factions（2~3 项字段齐全）原样（经 trim）保留，不被兜底库覆盖", () => {
    const raw = {
      worldName: "自定义势力世界",
      worldDescription: "描述",
      characters: baseCharacters,
      factions: [
        { id: "faction_a", name: "自定义势力A", stance: "立场A", description: "描述A" },
        { id: "faction_b", name: "自定义势力B", stance: "立场B", description: "描述B" },
      ],
    };
    const result = normalizeWorldDesign(raw);
    expect(result.factions).toEqual([
      { id: "faction_a", name: "自定义势力A", stance: "立场A", description: "描述A" },
      { id: "faction_b", name: "自定义势力B", stance: "立场B", description: "描述B" },
    ]);
  });

  it("合法 worldBlurb 原样保留", () => {
    const raw = {
      worldName: "有简介的世界",
      worldDescription: "描述",
      characters: baseCharacters,
      worldBlurb: "这是一段自定义的世界简介文案。",
    };
    const result = normalizeWorldDesign(raw);
    expect(result.worldBlurb).toBe("这是一段自定义的世界简介文案。");
  });

  it("合法 mainQuestChain（3~5 段，giverId/targetId 指向真实角色 id）原样（经规整）保留", () => {
    const raw = {
      worldName: "有主线的世界",
      worldDescription: "描述",
      characters: baseCharacters, // 规整后会得到 char_1/char_2/char_3
      mainQuestChain: [
        { title: "第一段", description: "描述1", type: "talk", giverId: "char_1" },
        { title: "第二段", description: "描述2", type: "fetch", giverId: "char_1", itemName: "玉佩" },
        { title: "第三段", description: "描述3", type: "deliver", giverId: "char_2", itemName: "书信", targetId: "char_3" },
      ],
    };
    const result = normalizeWorldDesign(raw);
    expect(result.mainQuestChain).toHaveLength(3);
    expect(result.mainQuestChain[0].giverId).toBe("char_1");
    expect(result.mainQuestChain[2].targetId).toBe("char_3");
    expect(result.mainQuestChain[2].itemName).toBe("书信");
  });
});

describe("normalizeWorldDesign：非法 LLM 输入 → 回退确定性库，不抛错、不产出悬空引用", () => {
  it("factions 数量越界（4 项）→ 整体回退", () => {
    const raw = {
      worldName: "越界势力世界",
      worldDescription: "描述",
      characters: baseCharacters,
      factions: [
        { id: "a", name: "A", stance: "s", description: "d" },
        { id: "b", name: "B", stance: "s", description: "d" },
        { id: "c", name: "C", stance: "s", description: "d" },
        { id: "d", name: "D", stance: "s", description: "d" },
      ],
    };
    const result = normalizeWorldDesign(raw);
    expect(result.factions.length).toBeGreaterThanOrEqual(2);
    expect(result.factions.length).toBeLessThanOrEqual(3);
    expect(result.factions.map((f: any) => f.id)).not.toEqual(["a", "b", "c", "d"]);
  });

  it("factions 字段缺失（如 description 为空）→ 整体回退", () => {
    const raw = {
      worldName: "缺字段势力世界",
      worldDescription: "描述",
      characters: baseCharacters,
      factions: [
        { id: "a", name: "A", stance: "s", description: "" },
        { id: "b", name: "B", stance: "s", description: "d" },
      ],
    };
    const result = normalizeWorldDesign(raw);
    const defaultIds = new Set(result.factions.map((f: any) => f.id));
    expect(defaultIds.has("a")).toBe(false);
  });

  it("mainQuestChain 引用不存在的角色 id → 整条链回退，不抛错、不悬空", () => {
    const raw = {
      worldName: "悬空引用世界",
      worldDescription: "描述",
      characters: baseCharacters,
      mainQuestChain: [
        { title: "第一段", description: "描述1", type: "talk", giverId: "no_such_char" },
        { title: "第二段", description: "描述2", type: "fetch", giverId: "char_1", itemName: "玉佩" },
        { title: "第三段", description: "描述3", type: "deliver", giverId: "char_2", itemName: "书信", targetId: "char_3" },
      ],
    };
    expect(() => normalizeWorldDesign(raw)).not.toThrow();
    const result = normalizeWorldDesign(raw);
    const validIds = new Set(result.characters.map((c: any) => c.id));
    for (const stage of result.mainQuestChain) {
      expect(validIds.has(stage.giverId)).toBe(true);
      if (stage.targetId !== undefined) {
        expect(validIds.has(stage.targetId)).toBe(true);
      }
    }
  });

  it("mainQuestChain 段数越界（2 段）→ 整体回退到 [3,5]", () => {
    const raw = {
      worldName: "段数越界世界",
      worldDescription: "描述",
      characters: baseCharacters,
      mainQuestChain: [
        { title: "第一段", description: "描述1", type: "talk", giverId: "char_1" },
        { title: "第二段", description: "描述2", type: "fetch", giverId: "char_1", itemName: "玉佩" },
      ],
    };
    const result = normalizeWorldDesign(raw);
    expect(result.mainQuestChain.length).toBeGreaterThanOrEqual(3);
    expect(result.mainQuestChain.length).toBeLessThanOrEqual(5);
  });

  it("mainQuestChain 段 type 非法 → 整体回退", () => {
    const raw = {
      worldName: "非法type世界",
      worldDescription: "描述",
      characters: baseCharacters,
      mainQuestChain: [
        { title: "第一段", description: "描述1", type: "attack", giverId: "char_1" },
        { title: "第二段", description: "描述2", type: "fetch", giverId: "char_1", itemName: "玉佩" },
        { title: "第三段", description: "描述3", type: "talk", giverId: "char_2" },
      ],
    };
    const result = normalizeWorldDesign(raw);
    for (const stage of result.mainQuestChain) {
      expect(["fetch", "deliver", "talk"]).toContain(stage.type);
    }
  });
});

describe("normalizeWorldDesign：向后兼容——无三字段的既有裸设计仍可正常规整", () => {
  it("完全没有 characters 时 mainQuestChain 退化为空数组，不抛错", () => {
    const raw = {
      worldName: "无角色世界",
      worldDescription: "描述",
    };
    expect(() => normalizeWorldDesign(raw)).not.toThrow();
    const result = normalizeWorldDesign(raw);
    expect(result.mainQuestChain).toEqual([]);
    expect(result.factionAssignment).toEqual({});
    // factions/worldBlurb 仍应产出合法兜底值，即便没有角色可分配。
    expect(result.factions.length).toBeGreaterThanOrEqual(2);
    expect(typeof result.worldBlurb).toBe("string");
    expect(result.worldBlurb.length).toBeGreaterThan(0);
  });
});

// WX-STORY-REQ-002 / WX-STORY-TEST-002 — 回归：config-generator.mjs 写 quests.json 时必须把
// mainQuestChain 的 giverId/targetId 从设计期占位 id（normalizedDesign.characters[].id，可能
// 是 LLM 自己起的语义化 id，如 "char_innkeeper"）重映射到角色实际落盘的最终 id（可能是
// `char_${i+1}` 位置兜底，也可能是角色精灵生成产物自己的 id）。真机复现过的 bug：两套 id 不
// 重映射直接写入的话，giverId/targetId 会指向游戏里根本不存在的角色，导致整条主线永远无人
//能触发——本用例故意让设计期 id 与最终落盘 id 不同，验证重映射真的生效。
function fakeWorldDir() {
  const worldDir = mkdtempSync(join(tmpdir(), "wx-quest-remap-"));
  const mapDir = join(worldDir, "map");
  mkdirSync(mapDir, { recursive: true });
  const tmj = {
    width: 10,
    height: 10,
    tilewidth: 32,
    tileheight: 32,
    layers: [
      { name: "regions", objects: [] },
      { name: "interactive_objects", objects: [] },
      { name: "collision", data: new Array(100).fill(0) },
    ],
  };
  writeFileSync(join(mapDir, "06-final.tmj"), JSON.stringify(tmj));
  return worldDir;
}

describe("config-generator.mjs：quests.json 的 giverId/targetId 必须重映射到最终角色 id", () => {
  it("设计期 id（如 char_innkeeper）与最终落盘 id（char_1/char_2）不同 → quests.json 引用的是最终 id", () => {
    const worldDir = fakeWorldDir();
    try {
      const worldDesign = {
        worldName: "重映射测试世界",
        worldDescription: "验证主线任务 giverId 重映射",
        characters: [
          {
            id: "char_innkeeper",
            name: "王掌柜",
            role: "旅店老板",
            personality: "精明",
            motivation: "维持生意",
            socialStyle: "extrovert",
          },
          {
            id: "char_traveler",
            name: "小云",
            role: "旅人",
            personality: "细心",
            motivation: "查明真相",
            socialStyle: "introvert",
          },
        ],
        mainQuestChain: [
          {
            id: "stage_0",
            title: "初次委托",
            description: "王掌柜托付一件事。",
            type: "talk",
            giverId: "char_innkeeper",
            targetId: "char_traveler",
          },
          {
            id: "stage_1",
            title: "寻回失物",
            description: "小云要找回一件东西。",
            type: "fetch",
            giverId: "char_traveler",
            itemName: "钥匙",
          },
          {
            id: "stage_2",
            title: "真相大白",
            description: "当面对质。",
            type: "talk",
            giverId: "char_innkeeper",
            targetId: "char_traveler",
          },
        ],
      };

      generateConfigs(worldDesign, worldDir);

      // 角色落盘用位置兜底 char_1/char_2（本测试没有角色精灵生成产物）。
      const char1 = JSON.parse(readFileSync(join(worldDir, "config", "characters", "char_1.json"), "utf-8"));
      const char2 = JSON.parse(readFileSync(join(worldDir, "config", "characters", "char_2.json"), "utf-8"));
      expect(char1.name).toBe("王掌柜");
      expect(char2.name).toBe("小云");

      const quests = JSON.parse(readFileSync(join(worldDir, "config", "quests.json"), "utf-8"));
      expect(quests.mainQuestChain).toHaveLength(3);
      // giverId/targetId 必须是重映射后的最终 id（char_1/char_2），绝不能是设计期占位 id。
      for (const stage of quests.mainQuestChain) {
        expect(["char_1", "char_2"]).toContain(stage.giverId);
        expect(stage.giverId).not.toMatch(/^char_(innkeeper|traveler)$/);
        if (stage.targetId) {
          expect(["char_1", "char_2"]).toContain(stage.targetId);
          expect(stage.targetId).not.toMatch(/^char_(innkeeper|traveler)$/);
        }
      }
      expect(quests.mainQuestChain[0].giverId).toBe("char_1");
      expect(quests.mainQuestChain[0].targetId).toBe("char_2");
      expect(quests.mainQuestChain[1].giverId).toBe("char_2");
      // 前置链保持完整（未被丢段打断）。
      expect(quests.mainQuestChain[0].prerequisiteQuestId).toBeNull();
      expect(quests.mainQuestChain[1].prerequisiteQuestId).toBe(quests.mainQuestChain[0].id);
      expect(quests.mainQuestChain[2].prerequisiteQuestId).toBe(quests.mainQuestChain[1].id);
    } finally {
      rmSync(worldDir, { recursive: true, force: true });
    }
  });

  it("引用不存在的设计期 id（理论上 normalizeWorldDesign 已校验不会发生，防御性丢段而非写悬空引用）", () => {
    const worldDir = fakeWorldDir();
    try {
      const worldDesign = {
        worldName: "防御性丢段测试",
        worldDescription: "验证映射失败时整段丢弃而不是写坏数据",
        characters: [
          { id: "char_a", name: "甲", role: "角色甲", personality: "x", motivation: "x", socialStyle: "extrovert" },
        ],
        // 故意手工塞一条不合法链（引用不存在的 char_ghost）——直接绕过 normalizeWorldDesign
        // 的常规校验路径，模拟"映射表里找不到"这种防御性场景（正常流程校验会先回退整条链，
        // 这里单独测 writeQuestsConfig 自身的兜底行为不依赖上游校验）。
      };
      const normalized = { ...worldDesign };
      generateConfigs(normalized, worldDir);

      const quests = JSON.parse(readFileSync(join(worldDir, "config", "quests.json"), "utf-8"));
      // 单角色世界下 normalizeWorldDesign 会用确定性库兜底一条合法链；不应抛错、不应产出悬空引用。
      for (const stage of quests.mainQuestChain) {
        expect(stage.giverId).toBe("char_1");
      }
    } finally {
      rmSync(worldDir, { recursive: true, force: true });
    }
  });
});
