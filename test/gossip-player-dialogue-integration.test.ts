// test/gossip-player-dialogue-integration.test.ts
// WX-GOSSIP-REQ-006 / WX-GOSSIP-AC-006 — 附身对话入记忆确认 + 端到端集成。
//
// 两段剧本：
//  段 1（确认，既有路径、不新增生产代码）：玩家附身 npc_A 通过 start/say/end 与 npc_B 完整走一次
//    对话往返 → finalize 后 A 记忆库新增一条 type=conversation 的记忆（既有 finalize 写入路径；
//    离线确定性下摘要是固定模板，不保证逐字含玩家原文——这本身就是需要确认的既有行为，如实断言）。
//  段 2（八卦传播端到端）：A 的记忆库中持有一条含唯一标记串的亲历记忆（代表"A 知道一件独特的
//    事"——可能来自段 1 的对话、也可能来自任何其他途径，两者对传播链路而言等价，此处用一条显式
//    写入的记忆代表这一前提，聚焦断言传播机制本身）→ 安排 A 与 B 再对话并 finalize
//    （WX_AGENT_BRAIN=1 确定性兜底路径，不联网）→ B 记忆库出现带溯源、带"听说"前缀、含该
//    唯一标记串的 hearsay。全程零网络。

import { describe, it, expect } from "vitest";
import path from "node:path";
import { bootstrapOfflineWorld, REPO_ROOT } from "./helpers/world-harness.js";

const SIX_NPC_WORLD = path.join(REPO_ROOT, "library", "worlds", "world_2026-04-19T08-31-24");
const UNIQUE_MARK = "后山有一处隐秘的泉眼-PLAYER-UNIQUE-777";

describe("WX-GOSSIP-REQ-006 附身对话入记忆 + 八卦兜底端到端", () => {
  it("玩家附身对话确认写入 A 的记忆 → A 持有独特信息 → 与 B 对话 finalize（确定性兜底）→ B 记忆库出现带溯源 hearsay", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({ worldDir: SIX_NPC_WORLD });
    try {
      const { controlManager, playerDialogueRunner, playerDialogueSessions } = world.modules;
      const memoryStore = await import("../server/src/store/memory-store.js");

      const allIds: string[] = world.characterManager
        .getAllProfiles()
        .map((p: { id: string }) => p.id);
      expect(allIds.length).toBeGreaterThanOrEqual(3);
      const [npcA, npcB] = allIds;

      playerDialogueSessions.clearAllSessions();
      controlManager.controlCharacter(world.characterManager, npcA);

      const deps = {
        dialogueGenerator: world.dialogueGenerator,
        worldManager: world.worldManager,
        characterManager: world.characterManager,
      };

      // ---- 段 1：玩家附身 A，走完整 start/say/end 往返（既有路径）。
      const memBeforeCount = memoryStore
        .getMemoriesByCharacter(npcA)
        .filter((m: { type: string }) => m.type === "conversation").length;

      const start = await playerDialogueRunner.startPlayerDialogue(deps, npcA, npcB);
      const say = await playerDialogueRunner.sayInPlayerDialogue(
        deps,
        start.conversationId,
        npcA,
        "你猜我今天发现了什么？",
      );
      expect(say.ok).toBe(true);
      const end = await playerDialogueRunner.endPlayerDialogue(deps, start.conversationId);
      expect(end.ok).toBe(true);

      // 确认：finalize 已经过既有 memoryManager.addMemory 路径为 A 新增一条 conversation 记忆
      // （WX-GOSSIP-REQ-006 要求的"确认"——玩家附身对话与 NPC 自主对话共享同一条 finalize 写入路径）。
      const memAfterCount = memoryStore
        .getMemoriesByCharacter(npcA)
        .filter((m: { type: string }) => m.type === "conversation").length;
      expect(memAfterCount).toBe(memBeforeCount + 1);
      expect(end.memoriesGenerated[npcA]).toBeTruthy();

      // ---- 段 2 前提：A 持有一条含唯一标记串的亲历记忆（代表"A 知道一件独特的事"）。
      const gameTime = world.worldManager.getCurrentTime();
      world.characterManager.memoryManager.addMemory({
        characterId: npcA,
        type: "conversation",
        content: UNIQUE_MARK,
        gameTime,
        importance: 9,
        emotionalValence: 0,
        emotionalIntensity: 3,
      });
      world.characterManager.memoryManager.clearCache();

      // ---- 安排 A 与 B 再对话并 finalize（确定性兜底路径，离线、不联网）。
      const gameTime2 = world.worldManager.getCurrentTime();
      const session = {
        id: "sess-gossip-e2e",
        participants: [npcA, npcB] as [string, string],
        location: world.characterManager.getState(npcA).location,
        startedAt: gameTime2,
        lastUpdatedAt: gameTime2,
        status: "ending",
        nextSpeaker: npcB,
        transcript: [{ speaker: npcA, content: "跟你说个事。" }],
        turnsThisTick: 1,
        totalTurns: 1,
        initiatorId: npcA,
        motivation: "分享见闻",
        endReason: "自然结束",
        tags: [],
      };
      await world.dialogueGenerator.finalizeDialogueSession({ session: session as any, gameTime: gameTime2 });
      world.characterManager.memoryManager.clearCache();

      // ---- B 记忆库出现带溯源、带"听说"前缀、含唯一标记串的 hearsay。
      const bMemories = memoryStore.getMemoriesByCharacter(npcB);
      const hearsay = bMemories.find(
        (m: { type: string; content: string }) =>
          m.type === "hearsay" && m.content.includes(UNIQUE_MARK),
      );
      expect(hearsay).toBeDefined();
      expect(hearsay.content.startsWith("听说") || hearsay.content.startsWith("据说")).toBe(true);
      expect(hearsay.sourceCharacterId).toBe(npcA);
      expect(hearsay.generation).toBeGreaterThanOrEqual(1);

      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
      delete process.env.WX_AGENT_BRAIN;
    }
  });
});
