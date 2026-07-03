// test/brain-sandbox-isolation.test.ts
// WX-BRAIN-REQ-014 / WX-BRAIN-AC-014 — 蓝箱子隔离验收（确定性路径，进 CI）。
//
// 剧本：
//  1. god/whisper 给 npc_A（laozhang）注入唯一事实 X（含唯一标记串）。
//  2. 采访其余 NPC（读其记忆库检索）→ 断言不含 X（未对话不知道）。
//  3. 安排 npc_A 与 npc_B（xiaoli）对话并 finalize（确定性路径，finalize 显式带溯源 hearsay）
//     → npc_B 记忆库出现带溯源（源=npc_A、代际标记 gen1、type=hearsay）的记录，
//     且其他未参与 NPC 仍不含 X。
//  全程零网络、不抛。
//
// 依赖说明（见 spec/018 AC-014）：离线 dialogue_finalize 默认不产 hearsay（确定性八卦兜底属
// 活小镇第二步）。因此「对话后获知」经 finalize 的 hearsayGenerated 溯源写入路径断言——
// 注入一个返回 hearsayGenerated 的确定性 llmClient 替身，驱动 DialogueGenerator 真实的
// applyFinalization 溯源分支（非直接手写记忆），完整验证「溯源存在 + 未参与者不知道」。

import { describe, it, expect } from "vitest";
import path from "node:path";
import { bootstrapOfflineWorld, REPO_ROOT } from "./helpers/world-harness.js";

const FACT_MARK = "地窖里藏着一只蓝色箱子-UNIQUE-XYZ";
const NPC_A = "laozhang"; // 被注入唯一事实
const NPC_B = "xiaoli"; // 对话后允许知道

// 6-NPC 内置世界，用于「采访其余 5 人全部不知道」的多方隔离断言。
const SIX_NPC_WORLD = path.join(REPO_ROOT, "library", "worlds", "world_2026-04-19T08-31-24");

describe("WX-BRAIN-REQ-014 蓝箱子隔离验收（AC-014）", () => {
  it("whisper 注入 A → 其余 NPC 不知道；对话后 B 获知且记忆带溯源，未参与者仍不知道", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const gameTime = world.worldManager.getCurrentTime();
      const memoryManager = world.characterManager.memoryManager;
      const memoryStore = await import("../server/src/store/memory-store.js");
      const memoryContentsOf = (characterId: string): string[] =>
        memoryStore
          .getMemoriesByCharacter(characterId)
          .map((m: { content: string }) => m.content);
      const allIds: string[] = world.characterManager
        .getAllProfiles()
        .map((p: { id: string }) => p.id);

      // ---- 1. god/whisper 给 A 注入唯一事实 X（镜像 /api/god/whisper 的 addMemory 路径）。
      memoryManager.addMemory({
        characterId: NPC_A,
        type: "observation",
        content: FACT_MARK,
        gameTime,
        importance: 9,
        emotionalValence: 0,
        emotionalIntensity: 4,
        tags: ["god", "whisper"],
      });
      memoryManager.clearCache();

      // ---- 2. 采访其余 NPC：其记忆库检索不含 X（未对话不知道）。
      for (const id of allIds) {
        if (id === NPC_A) continue;
        const contents = memoryContentsOf(id);
        expect(contents.join("\n")).not.toContain(FACT_MARK);
        // 检索路径同样不泄漏（retrieveMemories 按 characterId 隔离）。
        const retrieved = memoryManager.retrieveMemories({
          characterId: id,
          currentTime: gameTime,
          contextKeywords: ["蓝色", "箱子", "地窖"],
          topK: 10,
        });
        expect(retrieved.map((m: { content: string }) => m.content).join("\n")).not.toContain(FACT_MARK);
      }

      // A 自己知道（sanity）。
      expect(memoryContentsOf(NPC_A).join("\n")).toContain(FACT_MARK);

      // ---- 3. 安排 A 与 B 对话并 finalize，走带溯源 hearsay 的确定性路径。
      // 构造一个只在 dialogue_finalize 返回 hearsayGenerated 的确定性 llmClient 替身，
      // 驱动 DialogueGenerator 真实的 applyFinalization 溯源写入分支。
      const { DialogueGenerator } = await import(
        "../server/src/simulation/dialogue-generator.js"
      );
      const hearsayText = `听说${FACT_MARK}`;
      const finalizeStub = {
        async call(params: { options: { taskType: string } }) {
          if (params.options.taskType === "dialogue_finalize") {
            return {
              data: {
                memoriesGenerated: { [NPC_A]: "和小李聊了地窖的事", [NPC_B]: "老张跟我说了个秘密" },
                hearsayGenerated: { [NPC_B]: hearsayText },
                tags: ["deterministic"],
                endReason: "确定性收尾",
              },
              usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
              model: "stub",
              durationMs: 0,
            };
          }
          throw new Error("unexpected taskType in stub");
        },
      };
      const gen = new DialogueGenerator(
        finalizeStub,
        world.promptBuilder,
        world.characterManager,
        world.worldManager,
      );

      const session = {
        id: "sess-1",
        participants: [NPC_A, NPC_B] as [string, string],
        location: world.characterManager.getState(NPC_A).location,
        startedAt: gameTime,
        lastUpdatedAt: gameTime,
        status: "ending",
        nextSpeaker: NPC_B,
        transcript: [
          { speaker: NPC_A, content: "我跟你说件事。" },
          { speaker: NPC_B, content: "你说。" },
        ],
        turnsThisTick: 2,
        totalTurns: 2,
        initiatorId: NPC_A,
        motivation: "分享一个秘密",
        endReason: "自然结束",
        tags: [],
      };

      await gen.finalizeDialogueSession({ session: session as any, gameTime });
      memoryManager.clearCache();

      // ---- B 记忆库出现带溯源的 hearsay：type=hearsay、relatedCharacters 含 A、tags 含 hearsay。
      const bMemories = memoryStore.getMemoriesByCharacter(NPC_B);
      const hearsay = bMemories.find(
        (m: { type: string; content: string }) =>
          m.type === "hearsay" && m.content.includes(FACT_MARK),
      );
      expect(hearsay).toBeDefined();
      expect(hearsay.relatedCharacters).toContain(NPC_A); // 溯源：源=注入方
      expect(hearsay.tags).toContain("hearsay");

      // ---- 未参与对话的 NPC 仍不含 X（隔离没被 finalize 破坏）。
      for (const id of allIds) {
        if (id === NPC_A || id === NPC_B) continue;
        expect(memoryContentsOf(id).join("\n")).not.toContain(FACT_MARK);
      }

      // ---- 全程零网络。
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("6-NPC 世界：whisper 注入 1 人 → 其余 5 人记忆库检索全部不含 X（未对话不知道）", async () => {
    const world = await bootstrapOfflineWorld({ worldDir: SIX_NPC_WORLD });
    try {
      const gameTime = world.worldManager.getCurrentTime();
      const memoryManager = world.characterManager.memoryManager;
      const memoryStore = await import("../server/src/store/memory-store.js");
      const ids: string[] = world.characterManager
        .getAllProfiles()
        .map((p: { id: string }) => p.id);
      expect(ids.length).toBeGreaterThanOrEqual(3);

      const injectee = ids[0];
      memoryManager.addMemory({
        characterId: injectee,
        type: "observation",
        content: FACT_MARK,
        gameTime,
        importance: 9,
        emotionalValence: 0,
        emotionalIntensity: 4,
        tags: ["god", "whisper"],
      });
      memoryManager.clearCache();

      for (const id of ids) {
        if (id === injectee) continue;
        const stored = memoryStore
          .getMemoriesByCharacter(id)
          .map((m: { content: string }) => m.content)
          .join("\n");
        expect(stored).not.toContain(FACT_MARK);
        const retrieved = memoryManager
          .retrieveMemories({
            characterId: id,
            currentTime: gameTime,
            contextKeywords: ["蓝色", "箱子", "地窖"],
            topK: 10,
          })
          .map((m: { content: string }) => m.content)
          .join("\n");
        expect(retrieved).not.toContain(FACT_MARK);
      }
      // 注入者自己知道。
      expect(
        memoryStore
          .getMemoriesByCharacter(injectee)
          .map((m: { content: string }) => m.content)
          .join("\n"),
      ).toContain(FACT_MARK);
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });
});
