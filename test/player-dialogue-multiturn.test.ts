import { describe, it, expect } from "vitest";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

// WX-MOVE-REQ-007 / WX-MOVE-TEST-007 — 玩家自由多轮对话（NPC 先开口 + say/end + 会话生命周期）。
// AC-007：start 建会话 + NPC 开场轮 + 事件入库（不写记忆）；say 追加玩家原文轮 + NPC 回话轮、
// 索引连续、touch 会话；end finalize 写双方记忆 + complete 事件 + 删会话 + 幂等；
// 过期/空串/非参与者报错；switchWorld/clearAll 清表；全程零网络（既有对话执行路径，非 LLM 直写）。

const deps = (world: Awaited<ReturnType<typeof bootstrapOfflineWorld>>) => ({
  dialogueGenerator: world.dialogueGenerator,
  worldManager: world.worldManager,
  characterManager: world.characterManager,
});

describe("玩家自由多轮对话（WX-MOVE-REQ-007）", () => {
  it("start：建会话 + 目标 NPC 先开口 + 对话事件入库（含 player_initiated），此时不写记忆", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { controlManager, eventStore, playerDialogueRunner, playerDialogueSessions } = world.modules;
      playerDialogueSessions.clearAllSessions();
      controlManager.controlCharacter(world.characterManager, "laozhang");

      const before = eventStore.countEvents({ type: "dialogue" });
      const start = await playerDialogueRunner.startPlayerDialogue(deps(world), "laozhang", "xiaoli");

      expect(start.conversationId).toBeTruthy();
      expect(start.done).toBe(false);
      expect(start.turns.length).toBe(1);
      // 目标 NPC 先开口。
      expect(start.turns[0].speaker).toBe("xiaoli");
      expect(typeof start.turns[0].content).toBe("string");
      expect(start.turns[0].content.length).toBeGreaterThan(0);

      // 对话事件入库（既有 eventStore 路径），开场轮 turnIndexStart=0、participants 含目标、player_initiated。
      expect(eventStore.countEvents({ type: "dialogue" })).toBe(before + 1);
      const ev = start.events[0];
      expect(ev.data.turnIndexStart).toBe(0);
      expect(ev.data.phase).toBe("turn");
      expect(ev.data.isFinal).toBe(false);
      expect(ev.data.participants).toEqual(["laozhang", "xiaoli"]);
      expect(ev.tags).toContain("player_initiated");

      // 会话存活、未收尾，此时双方均无对话记忆（记忆只在 end 写）。
      expect(playerDialogueSessions.getSession(start.conversationId)).toBeDefined();
      const memA = world.characterManager.memoryManager.getRecentMemories("laozhang", 10);
      const memB = world.characterManager.memoryManager.getRecentMemories("xiaoli", 10);
      expect(memA.some((m: any) => m.type === "conversation")).toBe(false);
      expect(memB.some((m: any) => m.type === "conversation")).toBe(false);

      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("say：追加玩家原文轮 + NPC 回话轮，turn 索引连续递增，会话被刷新", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { controlManager, playerDialogueRunner, playerDialogueSessions } = world.modules;
      playerDialogueSessions.clearAllSessions();
      controlManager.controlCharacter(world.characterManager, "laozhang");

      const start = await playerDialogueRunner.startPlayerDialogue(deps(world), "laozhang", "xiaoli");
      const cid = start.conversationId;

      const say1 = await playerDialogueRunner.sayInPlayerDialogue(deps(world), cid, "laozhang", "  你最近好吗？  ");
      expect(say1.ok).toBe(true);
      expect(say1.turns.length).toBe(2);
      // 玩家原文轮（trim、不被改写）。
      expect(say1.turns[0].speaker).toBe("laozhang");
      expect(say1.turns[0].content).toBe("你最近好吗？");
      // NPC 回话轮。
      expect(say1.turns[1].speaker).toBe("xiaoli");
      // 索引相对开场连续：开场 1 轮（index 0）→ say 从 index 1 起。
      expect(say1.events[0].data.turnIndexStart).toBe(1);

      const say2 = await playerDialogueRunner.sayInPlayerDialogue(deps(world), cid, "laozhang", "今天天气真好");
      expect(say2.ok).toBe(true);
      // start(1) + say1(2) = 3 → say2 从 index 3 起，索引不重叠、连续递增。
      expect(say2.events[0].data.turnIndexStart).toBe(3);
      expect(say2.turns[0].content).toBe("今天天气真好");

      // 会话仍在（被 touch 续命）。
      expect(playerDialogueSessions.getSession(cid)).toBeDefined();
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("玩家原文入库：say 的对话事件里玩家轮内容与输入逐字一致（非 AI 改写）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { controlManager, eventStore, playerDialogueRunner, playerDialogueSessions } = world.modules;
      playerDialogueSessions.clearAllSessions();
      controlManager.controlCharacter(world.characterManager, "laozhang");

      const start = await playerDialogueRunner.startPlayerDialogue(deps(world), "laozhang", "xiaoli");
      const msg = "我想打听一件事";
      await playerDialogueRunner.sayInPlayerDialogue(deps(world), start.conversationId, "laozhang", msg);

      const events = eventStore
        .queryEvents({ type: "dialogue" })
        .filter((e: any) => e.data.conversationId === start.conversationId);
      const playerTurns = events.flatMap((e: any) => e.data.turns).filter((t: any) => t.speaker === "laozhang");
      expect(playerTurns.some((t: any) => t.content === msg)).toBe(true);
    } finally {
      world.teardown();
    }
  });

  it("end：finalize 写双方对话记忆 + 落 complete 事件 + 删会话；再次 end 幂等", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { controlManager, eventStore, playerDialogueRunner, playerDialogueSessions } = world.modules;
      playerDialogueSessions.clearAllSessions();
      controlManager.controlCharacter(world.characterManager, "laozhang");

      const start = await playerDialogueRunner.startPlayerDialogue(deps(world), "laozhang", "xiaoli");
      await playerDialogueRunner.sayInPlayerDialogue(deps(world), start.conversationId, "laozhang", "你好");

      const completeBefore = eventStore.queryEvents({ type: "dialogue" }).filter((e: any) => e.data.phase === "complete").length;
      const end = await playerDialogueRunner.endPlayerDialogue(deps(world), start.conversationId);
      expect(end.done).toBe(true);

      // 双方对话记忆入库（既有 memoryManager 路径，非 LLM 直写）。
      const memA = world.characterManager.memoryManager.getRecentMemories("laozhang", 10);
      const memB = world.characterManager.memoryManager.getRecentMemories("xiaoli", 10);
      expect(memA.some((m: any) => m.type === "conversation")).toBe(true);
      expect(memB.some((m: any) => m.type === "conversation")).toBe(true);

      // complete 事件落库 + 会话已删。
      const completeAfter = eventStore.queryEvents({ type: "dialogue" }).filter((e: any) => e.data.phase === "complete").length;
      expect(completeAfter).toBe(completeBefore + 1);
      expect(playerDialogueSessions.getSession(start.conversationId)).toBeUndefined();

      // 幂等：再次 end 仍成功、不抛、不重复写。
      const again = await playerDialogueRunner.endPlayerDialogue(deps(world), start.conversationId);
      expect(again.done).toBe(true);
      const completeFinal = eventStore.queryEvents({ type: "dialogue" }).filter((e: any) => e.data.phase === "complete").length;
      expect(completeFinal).toBe(completeAfter);

      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("say 校验：过期会话→dialogue_expired；空串/非参与者→bad_request", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { controlManager, playerDialogueRunner, playerDialogueSessions } = world.modules;
      playerDialogueSessions.clearAllSessions();
      controlManager.controlCharacter(world.characterManager, "laozhang");

      const start = await playerDialogueRunner.startPlayerDialogue(deps(world), "laozhang", "xiaoli");
      const cid = start.conversationId;

      // 空白消息 → bad_request。
      const empty = await playerDialogueRunner.sayInPlayerDialogue(deps(world), cid, "laozhang", "   ");
      expect(empty).toEqual({ ok: false, code: "bad_request" });

      // 非会话参与者 → bad_request。
      const stranger = await playerDialogueRunner.sayInPlayerDialogue(deps(world), cid, "someone_else", "hi");
      expect(stranger).toEqual({ ok: false, code: "bad_request" });

      // 不存在/过期会话 → dialogue_expired。
      const gone = await playerDialogueRunner.sayInPlayerDialogue(deps(world), "no-such-conversation", "laozhang", "hi");
      expect(gone).toEqual({ ok: false, code: "dialogue_expired" });

      // 清表（模拟 switchWorld 换世界）后，原会话也变 dialogue_expired。
      playerDialogueSessions.clearAllSessions();
      const afterClear = await playerDialogueRunner.sayInPlayerDialogue(deps(world), cid, "laozhang", "still there?");
      expect(afterClear).toEqual({ ok: false, code: "dialogue_expired" });
    } finally {
      world.teardown();
    }
  });

  it("兼容：runPlayerDialogue 单次往返仍可用（start→end）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { controlManager, eventStore, playerDialogueRunner, playerDialogueSessions } = world.modules;
      playerDialogueSessions.clearAllSessions();
      controlManager.controlCharacter(world.characterManager, "laozhang");

      const before = eventStore.countEvents({ type: "dialogue" });
      const result = await playerDialogueRunner.runPlayerDialogue(deps(world), "laozhang", "xiaoli");

      expect(result.conversationId).toBeTruthy();
      expect(result.turns.length).toBeGreaterThanOrEqual(1);
      expect(eventStore.countEvents({ type: "dialogue" })).toBeGreaterThan(before);
      // 收尾后会话不残留。
      expect(playerDialogueSessions.getSession(result.conversationId)).toBeUndefined();
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });
});
