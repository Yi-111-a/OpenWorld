// test/flavor-prompt-injection.test.ts
// WX-FLAVOR-REQ-001~003 — 世界观卡 / 人设润色卡 / 地点卡钩子的 prompt 组装测试。
//
// 覆盖：
//  - buildWorldviewCard 纯函数：来源优先级、缺失时整段省略、约束句通用（不含世界专有词）。
//  - PromptBuilder 7 个模板（dialogue/dialogue-turn/dialogue-turn-speaker/dialogue-finalize/
//    reactive-decision/diary/reflection）均能注入 worldviewCard；sandbox-chat/micro-reflection/
//    memory-eval 不受影响（未越界）。
//  - personaCard 合并：normalizeCharacterProfile 优先级（persona > 档案），文件/条目缺失时
//    speakingStyle 逐字节不变（回归）。
//  - DialogueGenerator 的 locationCardProvider 钩子：不传 = 现状；传 fake provider → 地点行
//    出现在最终 dialogue-turn prompt；provider 返回 null → 不注入。

import { describe, it, expect } from "vitest";
import path from "node:path";
import { bootstrapOfflineWorld, REPO_ROOT } from "./helpers/world-harness.js";

// 注意：server 模块（含 prompt-builder.ts → config-loader.ts）的 CONFIGS_DIR 在模块顶层
// 按 import 时的 process.cwd() 计算一次并常驻缓存（ESM 模块单例）。本仓库 harness 约定
// （见 world-harness.ts 顶部注释）是"必须先 bootstrapOfflineWorld()（内部 chdir 到 server/）
// 再首次 import server 模块"。若本文件里任何一个测试在此之前就 import 了 prompt-builder.ts，
// 会把 CONFIGS_DIR poison 成基于原 cwd 的路径，后续所有测试（含其他 describe block）都会
// ENOENT。因此这里即使是纯函数测试，也統一在 bootstrapOfflineWorld() 之后才动态 import。
describe("buildWorldviewCard (WX-FLAVOR-AC-001)", () => {
  it("三个来源都缺失 → 返回空字符串（整段省略）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { buildWorldviewCard } = await import("../server/src/llm/prompt-builder.js");
      expect(buildWorldviewCard({})).toBe("");
      expect(buildWorldviewCard({ worldSocialContext: "  " })).toBe("");
    } finally {
      world.teardown();
    }
  });

  it("worldSocialContext 优先于 worldDescription/originalPrompt", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { buildWorldviewCard } = await import("../server/src/llm/prompt-builder.js");
      const card = buildWorldviewCard({
        worldSocialContext: "赛博朋克运河区的社会语境",
        worldDescription: "应被忽略的描述",
        originalPrompt: "应被忽略的原始提示词",
      });
      expect(card).toContain("赛博朋克运河区的社会语境");
      expect(card).not.toContain("应被忽略");
    } finally {
      world.teardown();
    }
  });

  it("worldSocialContext 缺失 → 回退 worldDescription", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { buildWorldviewCard } = await import("../server/src/llm/prompt-builder.js");
      const card = buildWorldviewCard({
        worldDescription: "结构先行生成的赛博朋克世界",
        originalPrompt: "应被忽略",
      });
      expect(card).toContain("结构先行生成的赛博朋克世界");
      expect(card).not.toContain("应被忽略");
    } finally {
      world.teardown();
    }
  });

  it("前两者都缺失 → 回退 originalPrompt", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { buildWorldviewCard } = await import("../server/src/llm/prompt-builder.js");
      const card = buildWorldviewCard({ originalPrompt: "一句话生成的原始提示词" });
      expect(card).toContain("一句话生成的原始提示词");
    } finally {
      world.teardown();
    }
  });

  it("非空来源 → 含通用硬性约束句，且约束句本身不含任何世界专有名词字面量", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { buildWorldviewCard } = await import("../server/src/llm/prompt-builder.js");
      const card = buildWorldviewCard({ worldSocialContext: "任意世界描述" });
      expect(card).toMatch(/时代\/科技\/社会语感/);
      expect(card).toMatch(/不要出现与设定明显不符的元素/);
      // 约束句通用：不应硬编码"赛博朋克"/"运河"这类具体世界词汇。
      const constraintLine = card
        .split("\n")
        .find((l) => l.includes("时代/科技/社会语感"))!;
      expect(constraintLine).not.toMatch(/赛博朋克|运河|水乡/);
    } finally {
      world.teardown();
    }
  });
});

describe("PromptBuilder 模板注入范围 (WX-FLAVOR-AC-001.3)", () => {
  it("dialogue-turn / dialogue-turn-speaker / dialogue / dialogue-finalize / reactive-decision / diary / reflection 均含 worldviewCard；sandbox-chat/micro-reflection/memory-eval 不含", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { PromptBuilder } = await import("../server/src/llm/prompt-builder.js");
      const pb = new PromptBuilder();
      pb.initialize();

      const profiles = world.characterManager.getAllProfiles();
      const [a, b] = profiles;
      const stateA = world.characterManager.getState(a.id);
      const stateB = world.characterManager.getState(b.id);
      const gameTime = world.worldManager.getCurrentTime();

      const MARKER = "MARKER-世界观-赛博朋克-测试专用-XYZ";

      const dialogueTurnMsgs = pb.buildDialogueTurnMessages({
        participants: [
          { profile: a, state: stateA, memoriesAboutOther: "" },
          { profile: b, state: stateB, memoriesAboutOther: "" },
        ],
        location: "某地",
        initiatorId: a.id,
        initiatorMotivation: "打招呼",
        gameTime,
        transcript: [],
        nextSpeaker: b.id,
        totalTurns: 0,
        worldSocialContext: MARKER,
      });
      expect(dialogueTurnMsgs[0].content).toContain(MARKER);

      const dialogueTurnSpeakerMsgs = pb.buildDialogueTurnMessagesForSpeaker({
        speaker: { profile: a, state: stateA },
        other: { profile: b },
        speakerMemories: "",
        motivation: "打招呼",
        location: "某地",
        gameTime,
        sharedTranscript: [],
        totalTurns: 0,
        worldSocialContext: MARKER,
      });
      expect(dialogueTurnSpeakerMsgs[0].content).toContain(MARKER);

      const dialogueMsgs = pb.buildDialogueMessages({
        participants: [
          { profile: a, state: stateA, memoriesAboutOther: "" },
          { profile: b, state: stateB, memoriesAboutOther: "" },
        ],
        location: "某地",
        initiatorId: a.id,
        initiatorMotivation: "打招呼",
        gameTime,
        worldSocialContext: MARKER,
      });
      expect(dialogueMsgs[0].content).toContain(MARKER);

      const finalizeMsgs = pb.buildDialogueFinalizeMessages({
        participants: [
          { profile: a, state: stateA, memoriesAboutOther: "" },
          { profile: b, state: stateB, memoriesAboutOther: "" },
        ],
        location: "某地",
        initiatorId: a.id,
        initiatorMotivation: "打招呼",
        gameTime,
        transcript: [],
        worldSocialContext: MARKER,
      });
      expect(finalizeMsgs[0].content).toContain(MARKER);

      const reactiveMsgs = pb.buildReactiveDecisionMessages({
        profile: a,
        state: stateA,
        gameTime,
        perception: {
          currentLocation: "某地",
          locationDescription: "",
          objectsHere: [],
          charactersHere: [],
          recentEnvironmentChanges: [],
        } as any,
        relevantMemories: "",
        actionMenu: "[idle]",
        worldSocialContext: MARKER,
      });
      expect(reactiveMsgs[0].content).toContain(MARKER);

      const diaryMsgs = pb.buildDiaryMessages({
        profile: a,
        todayMemories: "",
        gameDay: 1,
        worldSocialContext: MARKER,
      });
      expect(diaryMsgs[0].content).toContain(MARKER);

      const reflectionMsgs = pb.buildReflectionMessages({
        profile: a,
        gameDay: 1,
        recentMemories: "",
        worldSocialContext: MARKER,
      });
      expect(reflectionMsgs[0].content).toContain(MARKER);

      // 未越界：sandbox-chat / micro-reflection / memory-eval 的 builder 方法签名本身未新增
      // worldSocialContext/worldviewCard 相关参数（TypeScript 编译期已保证），此处再从模板源文件
      // 层面确认其内容未被新增 {{worldviewCard}} 占位符污染。
      const fs = await import("node:fs");
      const sandboxTemplate = fs.readFileSync(
        path.join(REPO_ROOT, "server", "configs", "prompts", "sandbox-chat.md"),
        "utf-8",
      );
      expect(sandboxTemplate).not.toContain("{{worldviewCard}}");
      const microReflectionTemplate = fs.readFileSync(
        path.join(REPO_ROOT, "server", "configs", "prompts", "micro-reflection.md"),
        "utf-8",
      );
      expect(microReflectionTemplate).not.toContain("{{worldviewCard}}");
      const memoryEvalTemplate = fs.readFileSync(
        path.join(REPO_ROOT, "server", "configs", "prompts", "memory-eval.md"),
        "utf-8",
      );
      expect(memoryEvalTemplate).not.toContain("{{worldviewCard}}");
    } finally {
      world.teardown();
    }
  });
});

describe("personaCard 合并优先级 (WX-FLAVOR-AC-002)", () => {
  it("personas.json 不存在 → speakingStyle 与改动前逐字节相同（回归）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const profiles = world.characterManager.getAllProfiles();
      const laozhang = profiles.find((p: any) => p.id === "laozhang")!;
      expect(laozhang.speakingStyle).toBe("慢条斯理，爱讲老话");
      expect(laozhang.personaCard).toBeUndefined();
    } finally {
      world.teardown();
    }
  });
});

describe("DialogueGenerator locationCardProvider 钩子 (WX-FLAVOR-AC-003)", () => {
  it("不传 deps → 组装出的 prompt 不含任何地点行", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { DialogueGenerator } = await import(
        "../server/src/simulation/dialogue-generator.js"
      );
      const capturedPrompts: string[] = [];
      const stub = {
        async call(params: { messages: { content: string }[]; options: { taskType: string } }) {
          capturedPrompts.push(params.messages[0].content);
          return {
            data: {
              speaker: "",
              content: "嗯。",
              shouldContinue: false,
              tags: ["test"],
            },
            usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
            model: "stub",
            durationMs: 0,
          };
        },
      };

      const gen = new DialogueGenerator(
        stub as any,
        world.promptBuilder,
        world.characterManager,
        world.worldManager,
        // deps omitted → current behaviour
      );

      const profiles = world.characterManager.getAllProfiles();
      const [a, b] = profiles;
      const gameTime = world.worldManager.getCurrentTime();

      await gen.generateNextTurn({
        session: {
          id: "sess-no-provider",
          participants: [a.id, b.id],
          location: world.characterManager.getState(a.id).location,
          startedAt: gameTime,
          lastUpdatedAt: gameTime,
          status: "active",
          nextSpeaker: b.id,
          transcript: [],
          turnsThisTick: 0,
          totalTurns: 0,
          initiatorId: a.id,
          motivation: "打招呼",
          tags: [],
        } as any,
        gameTime,
      });

      expect(capturedPrompts.length).toBe(1);
      expect(capturedPrompts[0]).not.toMatch(/你现在在【/);
    } finally {
      world.teardown();
    }
  });

  it("传入 fake provider 返回固定卡片 → 最终 prompt 含「你现在在【name】——purpose」行", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { DialogueGenerator } = await import(
        "../server/src/simulation/dialogue-generator.js"
      );
      const capturedPrompts: string[] = [];
      const stub = {
        async call(params: { messages: { content: string }[]; options: { taskType: string } }) {
          capturedPrompts.push(params.messages[0].content);
          return {
            data: {
              speaker: "",
              content: "嗯。",
              shouldContinue: false,
              tags: ["test"],
            },
            usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
            model: "stub",
            durationMs: 0,
          };
        },
      };

      const gen = new DialogueGenerator(
        stub as any,
        world.promptBuilder,
        world.characterManager,
        world.worldManager,
        {
          locationCardProvider: () => ({
            name: "老周的酒吧",
            purpose: "街区情报枢纽",
            owner: "老周",
          }),
        },
      );

      const profiles = world.characterManager.getAllProfiles();
      const [a, b] = profiles;
      const gameTime = world.worldManager.getCurrentTime();

      await gen.generateNextTurn({
        session: {
          id: "sess-with-provider",
          participants: [a.id, b.id],
          location: world.characterManager.getState(a.id).location,
          startedAt: gameTime,
          lastUpdatedAt: gameTime,
          status: "active",
          nextSpeaker: b.id,
          transcript: [],
          turnsThisTick: 0,
          totalTurns: 0,
          initiatorId: a.id,
          motivation: "打招呼",
          tags: [],
        } as any,
        gameTime,
      });

      expect(capturedPrompts.length).toBe(1);
      expect(capturedPrompts[0]).toContain("你现在在【老周的酒吧】——街区情报枢纽，由老周打理");
    } finally {
      world.teardown();
    }
  });

  it("provider 返回 null → 不注入地点行（无残留占位符）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { DialogueGenerator } = await import(
        "../server/src/simulation/dialogue-generator.js"
      );
      const capturedPrompts: string[] = [];
      const stub = {
        async call(params: { messages: { content: string }[] }) {
          capturedPrompts.push(params.messages[0].content);
          return {
            data: { speaker: "", content: "嗯。", shouldContinue: false, tags: [] },
            usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
            model: "stub",
            durationMs: 0,
          };
        },
      };

      const gen = new DialogueGenerator(
        stub as any,
        world.promptBuilder,
        world.characterManager,
        world.worldManager,
        { locationCardProvider: () => null },
      );

      const profiles = world.characterManager.getAllProfiles();
      const [a, b] = profiles;
      const gameTime = world.worldManager.getCurrentTime();

      await gen.generateNextTurn({
        session: {
          id: "sess-null-provider",
          participants: [a.id, b.id],
          location: world.characterManager.getState(a.id).location,
          startedAt: gameTime,
          lastUpdatedAt: gameTime,
          status: "active",
          nextSpeaker: b.id,
          transcript: [],
          turnsThisTick: 0,
          totalTurns: 0,
          initiatorId: a.id,
          motivation: "打招呼",
          tags: [],
        } as any,
        gameTime,
      });

      expect(capturedPrompts[0]).not.toMatch(/你现在在【/);
      expect(capturedPrompts[0]).not.toContain("{{locationLine}}");
    } finally {
      world.teardown();
    }
  });
});
