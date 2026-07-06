import { describe, it, expect } from "vitest";
import {
  DEFAULT_FACTIONS,
  DEFAULT_QUEST_CHAIN_TEMPLATE,
  instantiateQuestChain,
  assignFactions,
  fnv1aHex,
} from "../orchestrator/src/faction-library.mjs";

// WX-STORY-REQ-001 / WX-STORY-TEST-001 — 势力划分 + 主线任务大纲确定性库
// （镜像 generators/economy/src/occupations.mjs 的固定库 + 确定性选取模式）。

const characters = [
  { id: "char_1", name: "王掌柜" },
  { id: "char_2", name: "李捕快" },
  { id: "char_3", name: "阿福" },
];

describe("DEFAULT_FACTIONS：数量 + 双语文案", () => {
  it("zh：2~3 个势力，字段齐全非空", () => {
    const factions = DEFAULT_FACTIONS("zh");
    expect(factions.length).toBeGreaterThanOrEqual(2);
    expect(factions.length).toBeLessThanOrEqual(3);
    for (const f of factions) {
      expect(f.id).toBeTruthy();
      expect(f.name).toBeTruthy();
      expect(f.stance).toBeTruthy();
      expect(f.description).toBeTruthy();
    }
  });

  it("en：2~3 个势力，字段齐全非空，且与 zh 文案不同", () => {
    const zh = DEFAULT_FACTIONS("zh");
    const en = DEFAULT_FACTIONS("en");
    expect(en.length).toBeGreaterThanOrEqual(2);
    expect(en.length).toBeLessThanOrEqual(3);
    for (const f of en) {
      expect(f.name).toBeTruthy();
      expect(f.description).toBeTruthy();
    }
    expect(en[0].name).not.toBe(zh[0].name);
  });

  it("id 集合稳定（zh/en 用同一组 id，只是文案不同）", () => {
    const zhIds = DEFAULT_FACTIONS("zh").map((f) => f.id).sort();
    const enIds = DEFAULT_FACTIONS("en").map((f) => f.id).sort();
    expect(zhIds).toEqual(enIds);
  });
});

describe("DEFAULT_QUEST_CHAIN_TEMPLATE：3~5 段骨架", () => {
  it("zh/en 均在 [3,5] 段，每段 type 合法", () => {
    for (const lang of ["zh", "en"]) {
      const template = DEFAULT_QUEST_CHAIN_TEMPLATE(lang);
      expect(template.length).toBeGreaterThanOrEqual(3);
      expect(template.length).toBeLessThanOrEqual(5);
      for (const stage of template) {
        expect(["fetch", "deliver", "talk"]).toContain(stage.type);
        expect(stage.title).toBeTruthy();
        expect(stage.description).toBeTruthy();
      }
    }
  });
});

describe("fnv1aHex：纯函数确定性哈希", () => {
  it("同输入两次调用逐字符一致", () => {
    expect(fnv1aHex("hello world")).toBe(fnv1aHex("hello world"));
  });

  it("不同输入产生不同哈希（绝大多数情况下）", () => {
    expect(fnv1aHex("a")).not.toBe(fnv1aHex("b"));
  });
});

describe("instantiateQuestChain：确定性 + 无悬空引用", () => {
  const template = DEFAULT_QUEST_CHAIN_TEMPLATE("zh");

  it("同输入（template, characters, worldNameSeed）两次调用逐字段一致", () => {
    const a = instantiateQuestChain(template, characters, "我的世界");
    const b = instantiateQuestChain(template, characters, "我的世界");
    expect(a).toEqual(b);
  });

  it("不同 worldNameSeed 通常产生不同的 giver/target 选取", () => {
    const a = instantiateQuestChain(template, characters, "世界甲");
    const b = instantiateQuestChain(template, characters, "世界乙");
    // 至少有一处选取不同（种子化非常数函数的基本 sanity check）。
    const aKey = a.map((s) => `${s.giverId}|${s.targetId ?? ""}`).join(",");
    const bKey = b.map((s) => `${s.giverId}|${s.targetId ?? ""}`).join(",");
    expect(aKey).not.toBe(bKey);
  });

  it("段数与模板一致，每段 giverId/targetId（若存在）均是真实角色 id，无悬空引用", () => {
    const chain = instantiateQuestChain(template, characters, "测试世界");
    expect(chain.length).toBe(template.length);
    const validIds = new Set(characters.map((c) => c.id));
    for (const stage of chain) {
      expect(validIds.has(stage.giverId)).toBe(true);
      if (stage.targetId !== undefined) {
        expect(validIds.has(stage.targetId)).toBe(true);
      }
      expect(["fetch", "deliver", "talk"]).toContain(stage.type);
    }
  });

  it("fetch/deliver 段有 itemName；纯 talk 段允许无 itemName", () => {
    const chain = instantiateQuestChain(template, characters, "测试世界2");
    for (const stage of chain) {
      if (stage.type === "fetch" || stage.type === "deliver") {
        expect(stage.itemName).toBeTruthy();
      }
    }
  });

  it("角色数为空 → 返回空数组，不抛错", () => {
    expect(instantiateQuestChain(template, [], "空世界")).toEqual([]);
  });

  it("角色数为 1 → 无 targetId（避免 giver==target），仍不抛错", () => {
    const chain = instantiateQuestChain(template, [{ id: "solo" }], "独角戏");
    expect(chain.length).toBe(template.length);
    for (const stage of chain) {
      expect(stage.giverId).toBe("solo");
      expect(stage.targetId).toBeUndefined();
    }
  });
});

describe("assignFactions：确定性 + 全覆盖", () => {
  const factions = DEFAULT_FACTIONS("zh");

  it("同输入两次调用逐字段一致", () => {
    const a = assignFactions(factions, characters, "我的世界");
    const b = assignFactions(factions, characters, "我的世界");
    expect(a).toEqual(b);
  });

  it("每个角色都被分到一个合法势力 id", () => {
    const assignment = assignFactions(factions, characters, "测试世界");
    const validIds = new Set(factions.map((f) => f.id));
    for (const char of characters) {
      expect(validIds.has(assignment[char.id])).toBe(true);
    }
    expect(Object.keys(assignment)).toHaveLength(characters.length);
  });

  it("空势力库 → 返回空 Record，不抛错", () => {
    expect(assignFactions([], characters, "空势力")).toEqual({});
  });

  it("空角色列表 → 返回空 Record，不抛错", () => {
    expect(assignFactions(factions, [], "空角色")).toEqual({});
  });
});
