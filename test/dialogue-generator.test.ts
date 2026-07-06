// test/dialogue-generator.test.ts
// WX-TRAIT-REQ-002 / WX-TRAIT-TEST-002 — 离线兜底台词按 trait 分支（覆盖 AC-002a/b/c）。
//
// 覆盖：
//  - AC-002a：两个 traits 不同的角色，在离线/确定性模式下产出的台词不再逐字相同，且选中的
//    句子确实来自该 trait 的 traitFallbackLines（trait-library.ts）。
//  - AC-002b：无 traits 字段的角色，离线台词行为与改动前逐字节一致（回归，通用占位句不变）。
//  - AC-002c：同一角色+同一会话/轮次两次生成，选中的离线台词逐字一致。
//
// 用真实 LLMClient（WX_OFFLINE=1，走 offline-provider.ts 的 dialogue_turn 分支产出
// `tags:["offline"]` + 固定占位句），驱动 DialogueGenerator.generateNextTurn 的真实代码路径
// （而不是 stub llmClient 直接喂结果），这样才是在测"行为"而非"函数被调用"。

import { describe, it, expect } from "vitest";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";
import { traitFallbackLines, lowMoodFallbackLines } from "../server/src/core/trait-library.js";

async function makeSession(world: any, tags: string[] = []) {
  const profiles = world.characterManager.getAllProfiles();
  const [a, b] = profiles;
  const gameTime = world.worldManager.getCurrentTime();
  const location = world.characterManager.getState(a.id).location;
  return {
    a,
    b,
    gameTime,
    session: {
      id: "sess-trait-test",
      participants: [a.id, b.id],
      location,
      startedAt: gameTime,
      lastUpdatedAt: gameTime,
      status: "active",
      nextSpeaker: b.id,
      transcript: [],
      turnsThisTick: 0,
      totalTurns: 0,
      initiatorId: a.id,
      motivation: "打招呼",
      tags,
    },
  };
}

describe("DialogueGenerator 离线兜底台词按 trait 分支 (WX-TRAIT-AC-002)", () => {
  it("AC-002b：无 traits 字段的角色，离线台词与通用占位句一致（回归，字节不变）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { a, b, gameTime, session } = await makeSession(world);
      // baseline-world 的 fixture 角色本就无 traits 字段（正常读出为 []）。
      expect(b.traits ?? []).toEqual([]);

      const result = await world.dialogueGenerator.generateNextTurn({ session, gameTime });

      expect(result.tags).toContain("offline");
      expect(result.turn.content).toBe("……（离线占位台词）");
    } finally {
      world.teardown();
    }
  });

  it("AC-002a：两个不同 trait 的角色离线台词不再逐字相同，且各自选中句子来自对应 trait 的句池", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { a, b, gameTime, session } = await makeSession(world);

      // 直接在运行时给 speaker 赋不同 trait（CharacterManager 内部以同一对象引用存 profiles map，
      // 不改动 fixture 文件，不影响其他测试；镜像"角色属性可运行时变化"的测试便利手法）。
      const speakerProfile = world.characterManager.getProfile(b.id);

      speakerProfile.traits = ["trait_optimistic"];
      const resultOptimistic = await world.dialogueGenerator.generateNextTurn({
        session,
        gameTime,
      });

      speakerProfile.traits = ["trait_irritable"];
      const resultIrritable = await world.dialogueGenerator.generateNextTurn({
        session,
        gameTime,
      });

      expect(resultOptimistic.turn.content).not.toBe(resultIrritable.turn.content);
      expect(traitFallbackLines["trait_optimistic"]).toContain(resultOptimistic.turn.content);
      expect(traitFallbackLines["trait_irritable"]).toContain(resultIrritable.turn.content);
      // 两者都仍应命中离线兜底路径（tags 含 offline），只是 content 被 trait 分支替换。
      expect(resultOptimistic.tags).toContain("offline");
      expect(resultIrritable.tags).toContain("offline");
    } finally {
      world.teardown();
    }
  });

  it("AC-002a：覆盖第三组 trait（trait_reticent），选中句子同样来自对应句池", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { b, gameTime, session } = await makeSession(world);
      const speakerProfile = world.characterManager.getProfile(b.id);
      speakerProfile.traits = ["trait_reticent"];

      const result = await world.dialogueGenerator.generateNextTurn({ session, gameTime });

      expect(traitFallbackLines["trait_reticent"]).toContain(result.turn.content);
      expect(result.turn.content).not.toBe("……（离线占位台词）");
    } finally {
      world.teardown();
    }
  });

  it("AC-002c：同一角色 + 同一会话/轮次两次生成，选中的离线台词逐字一致", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { b, gameTime, session } = await makeSession(world);
      const speakerProfile = world.characterManager.getProfile(b.id);
      speakerProfile.traits = ["trait_warm"];

      const r1 = await world.dialogueGenerator.generateNextTurn({ session, gameTime });
      const r2 = await world.dialogueGenerator.generateNextTurn({ session, gameTime });

      expect(r1.turn.content).toBe(r2.turn.content);
    } finally {
      world.teardown();
    }
  });

  it("AC-002c：同一角色不同 totalTurns（不同轮次种子）可能选到不同句子，但仍在句池内", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { b, gameTime, session } = await makeSession(world);
      const speakerProfile = world.characterManager.getProfile(b.id);
      speakerProfile.traits = ["trait_humorous"];

      const picks = new Set<string>();
      for (let turn = 0; turn < 6; turn++) {
        const s = { ...session, totalTurns: turn };
        const r = await world.dialogueGenerator.generateNextTurn({ session: s, gameTime });
        expect(traitFallbackLines["trait_humorous"]).toContain(r.turn.content);
        picks.add(r.turn.content);
      }
      // trait_humorous 句池 3 句，6 个不同轮次种子应该不会恒定卡在同一句上。
      expect(picks.size).toBeGreaterThan(1);
    } finally {
      world.teardown();
    }
  });
});

describe("PromptBuilder dialogueToneHint 注入真实 LLM prompt (WX-TRAIT-REQ-002 后半段)", () => {
  it("角色有 traits 时，dialogue-turn prompt 含'性格提示'一行；无 traits 的角色 prompt 不受影响", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const profiles = world.characterManager.getAllProfiles();
      const [a, b] = profiles;
      const stateA = world.characterManager.getState(a.id);
      const stateB = world.characterManager.getState(b.id);
      const gameTime = world.worldManager.getCurrentTime();

      // 无 traits：prompt 不应含"性格提示"。
      const msgsWithoutTraits = world.promptBuilder.buildDialogueTurnMessages({
        participants: [
          { profile: a, state: stateA, memoriesAboutOther: "" },
          { profile: b, state: stateB, memoriesAboutOther: "" },
        ],
        location: "茶馆",
        initiatorId: a.id,
        initiatorMotivation: "打招呼",
        gameTime,
        transcript: [],
        nextSpeaker: b.id,
        totalTurns: 0,
      });
      expect(msgsWithoutTraits[0].content).not.toContain("性格提示");

      // 给 b 赋 trait_irritable，prompt 应含对应 dialogueToneHint 文案。
      const bProfile = world.characterManager.getProfile(b.id);
      bProfile.traits = ["trait_irritable"];

      const msgsWithTraits = world.promptBuilder.buildDialogueTurnMessages({
        participants: [
          { profile: a, state: stateA, memoriesAboutOther: "" },
          { profile: bProfile, state: stateB, memoriesAboutOther: "" },
        ],
        location: "茶馆",
        initiatorId: a.id,
        initiatorMotivation: "打招呼",
        gameTime,
        transcript: [],
        nextSpeaker: b.id,
        totalTurns: 0,
      });
      expect(msgsWithTraits[0].content).toContain("性格提示");
      expect(msgsWithTraits[0].content).toContain("语气冲、没耐心");
    } finally {
      world.teardown();
    }
  });
});

describe("DialogueGenerator 低情绪(mood)离线兜底台词 (WX-MOOD-AC-002b)", () => {
  it("mood < minor 阈值的角色，离线台词来自 lowMoodFallbackLines（优先于 trait 分支）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { a, b, gameTime, session } = await makeSession(world);
      void a;

      // 给说话人写入一条强烈负面记忆，把 mood 打到 minor(35) 阈值以下（baseline 50，
      // valence=-1 * intensity=10 * weight≈1 → mood≈40，不够；用多条强负面记忆确保够低）。
      for (let i = 0; i < 3; i++) {
        world.characterManager.memoryManager.addMemory({
          characterId: b.id,
          type: "experience",
          content: "遭遇了非常糟糕的事情",
          gameTime,
          importance: 8,
          emotionalValence: -1,
          emotionalIntensity: 10,
        });
      }

      const result = await world.dialogueGenerator.generateNextTurn({ session, gameTime });

      expect(result.tags).toContain("offline");
      expect(lowMoodFallbackLines).toContain(result.turn.content);
    } finally {
      world.teardown();
    }
  });

  it("mood 正常区间的角色不受影响（回归）：无负面记忆时离线台词走既有通用模板", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { b, gameTime, session } = await makeSession(world);
      // 未写入任何记忆 → mood 应为中性 baseline，不触发低落分支。
      const result = await world.dialogueGenerator.generateNextTurn({ session, gameTime });

      expect(result.tags).toContain("offline");
      expect(result.turn.content).toBe("……（离线占位台词）");
      expect(lowMoodFallbackLines).not.toContain(result.turn.content);
      void b;
    } finally {
      world.teardown();
    }
  });

  it("mood 低落 + 有 traits 时，低落兜底句优先于 trait 兜底句", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { b, gameTime, session } = await makeSession(world);
      const speakerProfile = world.characterManager.getProfile(b.id);
      speakerProfile.traits = ["trait_optimistic"];

      for (let i = 0; i < 3; i++) {
        world.characterManager.memoryManager.addMemory({
          characterId: b.id,
          type: "experience",
          content: "遭遇了非常糟糕的事情",
          gameTime,
          importance: 8,
          emotionalValence: -1,
          emotionalIntensity: 10,
        });
      }

      const result = await world.dialogueGenerator.generateNextTurn({ session, gameTime });

      expect(lowMoodFallbackLines).toContain(result.turn.content);
      expect(traitFallbackLines["trait_optimistic"]).not.toContain(result.turn.content);
    } finally {
      world.teardown();
    }
  });

  it("真实 LLM prompt 路径：mood 低落时含'情绪提示：最近心情低落'，正常 mood 不含该行", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const profiles = world.characterManager.getAllProfiles();
      const [a, b] = profiles;
      const stateA = world.characterManager.getState(a.id);
      const stateB = world.characterManager.getState(b.id);
      const gameTime = world.worldManager.getCurrentTime();

      const msgsNormal = world.promptBuilder.buildDialogueTurnMessages({
        participants: [
          { profile: a, state: stateA, memoriesAboutOther: "" },
          { profile: b, state: stateB, memoriesAboutOther: "" },
        ],
        location: "茶馆",
        initiatorId: a.id,
        initiatorMotivation: "打招呼",
        gameTime,
        transcript: [],
        nextSpeaker: b.id,
        totalTurns: 0,
        moodBelowMinor: { [b.id]: true },
      });
      expect(msgsNormal[0].content).toContain("情绪提示：最近心情低落");

      const msgsWithoutMoodHint = world.promptBuilder.buildDialogueTurnMessages({
        participants: [
          { profile: a, state: stateA, memoriesAboutOther: "" },
          { profile: b, state: stateB, memoriesAboutOther: "" },
        ],
        location: "茶馆",
        initiatorId: a.id,
        initiatorMotivation: "打招呼",
        gameTime,
        transcript: [],
        nextSpeaker: b.id,
        totalTurns: 0,
      });
      expect(msgsWithoutMoodHint[0].content).not.toContain("情绪提示");
    } finally {
      world.teardown();
    }
  });
});
