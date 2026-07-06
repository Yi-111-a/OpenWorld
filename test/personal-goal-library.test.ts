import { describe, it, expect } from "vitest";
import {
  DEFAULT_GOAL_TEMPLATES,
  DEFAULT_ITEM_NAMES,
  instantiatePersonalGoal,
} from "../orchestrator/src/personal-goal-library.mjs";
import { normalizeWorldDesign } from "../orchestrator/src/world-design-utils.mjs";
import { generateConfigs } from "../orchestrator/src/config-generator.mjs";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

// WX-STORY-REQ-004 / WX-STORY-TEST-004 — 每个角色的结构化个人目标（确定性库 + 规整/兜底 +
// 落盘）。

const characters = [
  { id: "char_1", name: "王掌柜" },
  { id: "char_2", name: "李捕快" },
  { id: "char_3", name: "阿福" },
];

describe("DEFAULT_GOAL_TEMPLATES / DEFAULT_ITEM_NAMES：固定库，字段齐全", () => {
  it("zh/en 均有若干条模板，type 合法，text 非空", () => {
    for (const lang of ["zh", "en"]) {
      const templates = DEFAULT_GOAL_TEMPLATES(lang);
      expect(templates.length).toBeGreaterThanOrEqual(5);
      expect(templates.length).toBeLessThanOrEqual(8);
      for (const t of templates) {
        expect(["fetch", "deliver", "talk"]).toContain(t.type);
        expect(t.textTemplate).toBeTruthy();
      }
      // 至少含一条不需要 target 的 fetch 模板（AC-004a 回退依赖）。
      expect(templates.some((t) => t.type === "fetch")).toBe(true);
      // 至少含一条需要 target 的 deliver/talk 模板。
      expect(templates.some((t) => t.type === "deliver" || t.type === "talk")).toBe(true);
    }
  });

  it("固定小物件库非空", () => {
    for (const lang of ["zh", "en"]) {
      const items = DEFAULT_ITEM_NAMES(lang);
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) {
        expect(typeof item).toBe("string");
        expect(item.length).toBeGreaterThan(0);
      }
    }
  });
});

describe("instantiatePersonalGoal：确定性", () => {
  it("同输入两次调用逐字段一致", () => {
    const a = instantiatePersonalGoal(characters[0], characters, "我的世界", "zh");
    const b = instantiatePersonalGoal(characters[0], characters, "我的世界", "zh");
    expect(a).toEqual(b);
  });

  it("不同角色通常产生不同的目标选取（sanity check，非常数函数）", () => {
    const goals = characters.map((c) => instantiatePersonalGoal(c, characters, "我的世界", "zh"));
    const keys = goals.map((g) => `${g.text}|${g.type}|${g.itemName ?? ""}|${g.targetId ?? ""}`);
    expect(new Set(keys).size).toBeGreaterThan(1);
  });

  it("产出结构合法：type 三选一，text 非空", () => {
    for (const char of characters) {
      const goal = instantiatePersonalGoal(char, characters, "结构校验世界", "zh");
      expect(["fetch", "deliver", "talk"]).toContain(goal.type);
      expect(goal.text).toBeTruthy();
    }
  });

  it("fetch/deliver 类型有 itemName；纯 talk 允许无 itemName", () => {
    for (const char of characters) {
      const goal = instantiatePersonalGoal(char, characters, "物品校验世界", "zh");
      if (goal.type === "fetch" || goal.type === "deliver") {
        expect(goal.itemName).toBeTruthy();
      }
    }
  });

  it("deliver/talk 类型的 targetId 是 allCharacters 里除自身外的真实 id，从不悬空、从不是自己", () => {
    const validIds = new Set(characters.map((c) => c.id));
    for (const char of characters) {
      const goal = instantiatePersonalGoal(char, characters, "目标校验世界", "zh");
      if (goal.type === "deliver" || goal.type === "talk") {
        expect(goal.targetId).toBeTruthy();
        expect(validIds.has(goal.targetId)).toBe(true);
        expect(goal.targetId).not.toBe(char.id);
      }
    }
  });

  it("多次种子/角色遍历，全部产出合法（回归 sanity across seeds）", () => {
    const validIds = new Set(characters.map((c) => c.id));
    for (const seed of ["seed_a", "seed_b", "seed_c", "seed_d", "seed_e"]) {
      for (const char of characters) {
        const goal = instantiatePersonalGoal(char, characters, seed, "zh");
        expect(["fetch", "deliver", "talk"]).toContain(goal.type);
        if (goal.targetId !== undefined) {
          expect(validIds.has(goal.targetId)).toBe(true);
          expect(goal.targetId).not.toBe(char.id);
        }
      }
    }
  });
});

describe("instantiatePersonalGoal：单角色世界优雅回退", () => {
  it("allCharacters 只含自身 → 从不产出 targetId，恒为 type:'fetch'", () => {
    const solo = { id: "solo" };
    for (const seed of ["独角戏1", "独角戏2", "独角戏3", "独角戏4"]) {
      const goal = instantiatePersonalGoal(solo, [solo], seed, "zh");
      expect(goal.type).toBe("fetch");
      expect(goal.targetId).toBeUndefined();
      expect(goal.itemName).toBeTruthy();
    }
  });

  it("allCharacters 为空数组（自身都不在内）→ 同样回退为 fetch，不抛错", () => {
    const solo = { id: "solo2" };
    const goal = instantiatePersonalGoal(solo, [], "空列表世界", "zh");
    expect(goal.type).toBe("fetch");
    expect(goal.targetId).toBeUndefined();
  });
});

describe("normalizeWorldDesign：personalGoal 缺失 → 兜底填充", () => {
  const baseCharacters = [
    { name: "王掌柜", role: "商贾" },
    { name: "李捕快", role: "捕快" },
    { name: "阿福", role: "伙计" },
  ];

  it("完全不含 personalGoal → 每个角色都被填充合法值", () => {
    const raw = {
      worldName: "个人目标世界",
      worldDescription: "描述",
      characters: baseCharacters,
    };
    const result = normalizeWorldDesign(raw);
    const validIds = new Set(result.characters.map((c: any) => c.id));
    for (const char of result.characters) {
      expect(char.personalGoal).toBeTruthy();
      expect(["fetch", "deliver", "talk"]).toContain(char.personalGoal.type);
      expect(char.personalGoal.text).toBeTruthy();
      if (char.personalGoal.targetId !== undefined) {
        expect(validIds.has(char.personalGoal.targetId)).toBe(true);
        expect(char.personalGoal.targetId).not.toBe(char.id);
      }
    }
  });

  it("同输入两次调用 personalGoal 逐字段一致（确定性）", () => {
    const raw = {
      worldName: "确定性个人目标世界",
      worldDescription: "描述",
      characters: baseCharacters,
    };
    const a = normalizeWorldDesign(raw);
    const b = normalizeWorldDesign(raw);
    expect(a.characters.map((c: any) => c.personalGoal)).toEqual(
      b.characters.map((c: any) => c.personalGoal),
    );
  });

  it("单角色世界 → 该角色的 personalGoal 恒为 fetch，无 targetId", () => {
    const raw = {
      worldName: "单角色世界",
      worldDescription: "描述",
      characters: [{ name: "独自一人", role: "隐士" }],
    };
    const result = normalizeWorldDesign(raw);
    expect(result.characters).toHaveLength(1);
    expect(result.characters[0].personalGoal.type).toBe("fetch");
    expect(result.characters[0].personalGoal.targetId).toBeUndefined();
  });
});

describe("normalizeWorldDesign：personalGoal 合法/非法输入", () => {
  const baseCharacters = [
    { name: "王掌柜", role: "商贾" },
    { name: "李捕快", role: "捕快" },
    { name: "阿福", role: "伙计" },
  ];

  it("合法 personalGoal（targetId 指向真实角色）原样（经规整）保留", () => {
    const raw = {
      worldName: "合法个人目标世界",
      worldDescription: "描述",
      characters: [
        { ...baseCharacters[0], personalGoal: { text: "想给阿福捎句话", type: "talk", targetId: "char_3" } },
        baseCharacters[1],
        baseCharacters[2],
      ],
    };
    const result = normalizeWorldDesign(raw);
    expect(result.characters[0].personalGoal).toEqual({
      text: "想给阿福捎句话",
      type: "talk",
      targetId: "char_3",
    });
  });

  it("targetId 指向不存在的角色 → 回退，不传播悬空引用", () => {
    const raw = {
      worldName: "悬空个人目标世界",
      worldDescription: "描述",
      characters: [
        { ...baseCharacters[0], personalGoal: { text: "想给某人捎句话", type: "talk", targetId: "no_such_char" } },
        baseCharacters[1],
        baseCharacters[2],
      ],
    };
    expect(() => normalizeWorldDesign(raw)).not.toThrow();
    const result = normalizeWorldDesign(raw);
    const validIds = new Set(result.characters.map((c: any) => c.id));
    const goal = result.characters[0].personalGoal;
    expect(goal).not.toEqual({ text: "想给某人捎句话", type: "talk", targetId: "no_such_char" });
    if (goal.targetId !== undefined) {
      expect(validIds.has(goal.targetId)).toBe(true);
    }
  });

  it("type 非法 → 回退", () => {
    const raw = {
      worldName: "非法type个人目标世界",
      worldDescription: "描述",
      characters: [
        { ...baseCharacters[0], personalGoal: { text: "想做点什么", type: "attack" } },
        baseCharacters[1],
        baseCharacters[2],
      ],
    };
    const result = normalizeWorldDesign(raw);
    expect(["fetch", "deliver", "talk"]).toContain(result.characters[0].personalGoal.type);
  });

  it("fetch 类型缺 itemName → 回退", () => {
    const raw = {
      worldName: "缺物品个人目标世界",
      worldDescription: "描述",
      characters: [
        { ...baseCharacters[0], personalGoal: { text: "想找点东西", type: "fetch" } },
        baseCharacters[1],
        baseCharacters[2],
      ],
    };
    const result = normalizeWorldDesign(raw);
    expect(result.characters[0].personalGoal.itemName).toBeTruthy();
  });

  it("talk 类型缺 targetId → 回退", () => {
    const raw = {
      worldName: "缺目标个人目标世界",
      worldDescription: "描述",
      characters: [
        { ...baseCharacters[0], personalGoal: { text: "想聊聊", type: "talk" } },
        baseCharacters[1],
        baseCharacters[2],
      ],
    };
    const result = normalizeWorldDesign(raw);
    const goal = result.characters[0].personalGoal;
    if (goal.type === "talk" || goal.type === "deliver") {
      expect(goal.targetId).toBeTruthy();
    }
  });
});

describe("normalizeWorldDesign：向后兼容——无角色世界", () => {
  it("完全没有 characters 时不抛错，characters 为空数组", () => {
    const raw = { worldName: "无角色世界", worldDescription: "描述" };
    expect(() => normalizeWorldDesign(raw)).not.toThrow();
    const result = normalizeWorldDesign(raw);
    expect(result.characters).toEqual([]);
  });
});

describe("config-generator.mjs：personalGoal 落盘", () => {
  it("写出的角色配置 JSON 含 personalGoal 字段（形状正确）", () => {
    const worldDir = mkdtempSync(join(tmpdir(), "wx-personal-goal-"));
    try {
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
          {
            name: "collision",
            data: new Array(100).fill(0),
          },
        ],
      };
      writeFileSync(join(mapDir, "06-final.tmj"), JSON.stringify(tmj));

      const worldDesign = {
        worldName: "落盘个人目标世界",
        worldDescription: "用于验证 personalGoal 落盘",
        characters: [
          { name: "王掌柜", role: "商贾", personality: "精明", motivation: "赚钱", socialStyle: "extrovert" },
          { name: "李捕快", role: "捕快", personality: "严谨", motivation: "维护治安", socialStyle: "extrovert" },
        ],
      };

      generateConfigs(worldDesign, worldDir);

      const char1 = JSON.parse(readFileSync(join(worldDir, "config", "characters", "char_1.json"), "utf-8"));
      expect(char1.personalGoal).toBeTruthy();
      expect(["fetch", "deliver", "talk"]).toContain(char1.personalGoal.type);
      expect(char1.personalGoal.text).toBeTruthy();

      const char2 = JSON.parse(readFileSync(join(worldDir, "config", "characters", "char_2.json"), "utf-8"));
      expect(char2.personalGoal).toBeTruthy();
    } finally {
      rmSync(worldDir, { recursive: true, force: true });
    }
  });
});
