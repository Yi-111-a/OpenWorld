import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// WX-STORY-REQ-001/004 — 修复"提示词模板从未要求 LLM 生成 factions/worldBlurb/mainQuestChain/
// personalGoal"的缺口：这几个字段此前只在 normalizeWorldDesign 的兜底路径里测过（"LLM 没给出时
// 能不能正确兜底"），从未验证过"LLM 到底有没有被要求生成它们"——导致即便真实调用 LLM，这几块
// 内容也必然是模板货。本测试断言提示词模板文本里确实要求了这些字段，且给出的示例 JSON：
//  (a) 本身合法可解析；
//  (b) 角色带 id，且主线/个人目标里引用的 giverId/targetId 都是真实存在的角色 id
//      （防止提示词自己给出一个校验不通过的坏示例，误导 LLM 模仿）。

const PROMPT_PATH = path.resolve(__dirname, "../orchestrator/prompts/design-world.md");
const promptText = fs.readFileSync(PROMPT_PATH, "utf-8");

function extractExampleJson(text: string): any {
  const match = text.match(/```json\r?\n([\s\S]*?)\r?\n```/);
  if (!match) throw new Error("design-world.md 里找不到示例 JSON 代码块");
  return JSON.parse(match[1]);
}

describe("design-world.md 提示词模板要求生成势力/世界简介/主线任务/个人目标", () => {
  it("文本里明确要求了 factions（2-3 个）、worldBlurb、mainQuestChain（3-5 段）、每角色 personalGoal", () => {
    expect(promptText).toMatch(/`factions`/);
    expect(promptText).toMatch(/2[–-]3/);
    expect(promptText).toMatch(/`worldBlurb`/);
    expect(promptText).toMatch(/`mainQuestChain`/);
    expect(promptText).toMatch(/3[–-]5/);
    expect(promptText).toMatch(/`personalGoal`/);
    // 角色必须带 id，且规则里要求 giverId/targetId 精确等于某个角色 id。
    expect(promptText).toMatch(/`characters`[\s\S]*?`id`/);
    expect(promptText).toMatch(/giverId.*targetId.*必须精确等于某个.*characters\[\]\.id|characters\[\]\.id/);
  });

  it("示例 JSON 本身合法、且 mainQuestChain/personalGoal 引用的 giverId/targetId 都指向真实存在的角色 id", () => {
    const example = extractExampleJson(promptText);
    expect(Array.isArray(example.characters)).toBe(true);
    const characterIds = new Set(example.characters.map((c: any) => c.id));
    expect(characterIds.size).toBeGreaterThan(0);
    for (const c of example.characters) {
      expect(typeof c.id).toBe("string");
      expect(c.id.length).toBeGreaterThan(0);
    }

    expect(Array.isArray(example.factions)).toBe(true);
    expect(example.factions.length).toBeGreaterThanOrEqual(2);
    expect(example.factions.length).toBeLessThanOrEqual(3);
    for (const f of example.factions) {
      expect(f.id).toBeTruthy();
      expect(f.name).toBeTruthy();
      expect(f.stance).toBeTruthy();
      expect(f.description).toBeTruthy();
    }

    expect(typeof example.worldBlurb).toBe("string");
    expect(example.worldBlurb.length).toBeGreaterThan(0);

    expect(Array.isArray(example.mainQuestChain)).toBe(true);
    for (const stage of example.mainQuestChain) {
      expect(["fetch", "deliver", "talk"]).toContain(stage.type);
      expect(characterIds.has(stage.giverId)).toBe(true);
      if (stage.targetId !== undefined) {
        expect(characterIds.has(stage.targetId)).toBe(true);
        expect(stage.targetId).not.toBe(stage.giverId);
      }
      if (stage.type === "fetch" || stage.type === "deliver") {
        expect(typeof stage.itemName).toBe("string");
        expect(stage.itemName.length).toBeGreaterThan(0);
      }
    }

    // 示例角色也带了 personalGoal，且结构合法。
    const withGoal = example.characters.find((c: any) => c.personalGoal);
    expect(withGoal).toBeTruthy();
    expect(["fetch", "deliver", "talk"]).toContain(withGoal.personalGoal.type);
  });
});
