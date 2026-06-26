import { describe, it, expect } from "vitest";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

// WX-MOVE-REQ-006 / WX-MOVE-TEST-006 — 玩家（被控角色）主动发起对话，走既有对话执行路径落库。
// AC-006：被控角色对邻近 AI 角色发起一次对话往返成功、对话记录入库；写入经既有对话执行路径（非 LLM 直写）。
// 浏览器层（点击发起 + 气泡播放 + 截图）由 e2e/player-dialogue.spec.ts 覆盖（env 门控）。

describe("玩家主动对话（既有对话执行路径）", () => {
  it("被控角色发起对话：返回轮次、对话事件入库、双方对话记忆入库", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { controlManager, eventStore, playerDialogueRunner } = world.modules;

      // 玩家接管 laozhang。
      controlManager.controlCharacter(world.characterManager, "laozhang");

      const dialogueBefore = eventStore.countEvents({ type: "dialogue" });

      const result = await playerDialogueRunner.runPlayerDialogue(
        {
          dialogueGenerator: world.dialogueGenerator,
          worldManager: world.worldManager,
          characterManager: world.characterManager,
        },
        "laozhang",
        "xiaoli",
      );

      // 往返成功：有对话轮次与会话 id。
      expect(result.conversationId).toBeTruthy();
      expect(result.turns.length).toBeGreaterThanOrEqual(1);

      // 对话事件入库（既有 eventStore 路径）。
      const dialogueAfter = eventStore.countEvents({ type: "dialogue" });
      expect(dialogueAfter).toBeGreaterThan(dialogueBefore);

      // 双方对话记忆入库（既有 memoryManager 路径，非 LLM 直写）。
      const memA = world.characterManager.memoryManager.getRecentMemories("laozhang", 10);
      const memB = world.characterManager.memoryManager.getRecentMemories("xiaoli", 10);
      expect(memA.some((m: any) => m.type === "conversation")).toBe(true);
      expect(memB.some((m: any) => m.type === "conversation")).toBe(true);

      // 零网络（离线替身）。
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });
});
