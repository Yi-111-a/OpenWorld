// test/brain-memory-isolation.test.ts
// WX-BRAIN-REQ-013 / WX-BRAIN-AC-013 — 记忆隔离加固。
//
// A) 对话台词按说话人分次：buildDialogueTurnMessagesForSpeaker 只注入当前说话人自己的记忆，
//    不含对方私有记忆检索结果；对话历史（transcript）合法共享。
// B) memory_eval 回填校验：verifyMemoryEvalBatch / runMemoryEvalWithVerification 纯函数。
//
// verify* 是纯函数（不触 DB），static-import 即可。prompt-builder 需要模板 → 用 harness（chdir）。

import { describe, it, expect } from "vitest";
import {
  verifyMemoryEvalBatch,
  runMemoryEvalWithVerification,
} from "../server/src/llm/memory-eval-verify.js";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

const A_MARK = "AAA-私有记忆-甲";
const B_MARK = "BBB-私有记忆-乙";

describe("WX-BRAIN-REQ-013.A 对话台词按说话人分次隔离（AC-013）", () => {
  it("speaker=A → prompt 含 A 记忆标记、不含 B 私有记忆标记；transcript 双方共享", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const pb = world.promptBuilder;
      const profileA = world.characterManager.getProfile("xiaoli");
      const profileB = world.characterManager.getProfile("laozhang");
      const stateA = world.characterManager.getState("xiaoli");
      const sharedTranscript = [{ speaker: "xiaoli", content: "共享的一句对话-SHARED" }];

      const msgsA = pb.buildDialogueTurnMessagesForSpeaker({
        speaker: { profile: profileA, state: stateA },
        other: { profile: profileB },
        speakerMemories: `- ${A_MARK}`,
        speakerHearsay: "（无）",
        motivation: "闲聊",
        location: "茶馆",
        gameTime: { day: 1, tick: 10 },
        sharedTranscript,
        totalTurns: 1,
      });
      const textA = msgsA.map((m: { content: string }) => m.content).join("\n");
      expect(textA).toContain(A_MARK);
      expect(textA).not.toContain(B_MARK);
      // 对话历史合法共享。
      expect(textA).toContain("SHARED");
    } finally {
      world.teardown();
    }
  });

  it("speaker=B → 对称：含 B 记忆、不含 A 私有记忆", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const pb = world.promptBuilder;
      const profileA = world.characterManager.getProfile("xiaoli");
      const profileB = world.characterManager.getProfile("laozhang");
      const stateB = world.characterManager.getState("laozhang");

      const msgsB = pb.buildDialogueTurnMessagesForSpeaker({
        speaker: { profile: profileB, state: stateB },
        other: { profile: profileA },
        speakerMemories: `- ${B_MARK}`,
        speakerHearsay: "（无）",
        motivation: "闲聊",
        location: "茶馆",
        gameTime: { day: 1, tick: 10 },
        sharedTranscript: [],
        totalTurns: 0,
      });
      const textB = msgsB.map((m: { content: string }) => m.content).join("\n");
      expect(textB).toContain(B_MARK);
      expect(textB).not.toContain(A_MARK);
    } finally {
      world.teardown();
    }
  });

  it("对照：既有 buildDialogueTurnMessages（未隔离）会同时含 A、B 记忆（证明隔离方法确有区别）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const pb = world.promptBuilder;
      const profileA = world.characterManager.getProfile("xiaoli");
      const profileB = world.characterManager.getProfile("laozhang");
      const stateA = world.characterManager.getState("xiaoli");
      const stateB = world.characterManager.getState("laozhang");

      const msgs = pb.buildDialogueTurnMessages({
        participants: [
          { profile: profileA, state: stateA, memoriesAboutOther: `- ${A_MARK}` },
          { profile: profileB, state: stateB, memoriesAboutOther: `- ${B_MARK}` },
        ],
        location: "茶馆",
        initiatorId: "xiaoli",
        initiatorMotivation: "闲聊",
        gameTime: { day: 1, tick: 10 },
        transcript: [],
        nextSpeaker: "xiaoli",
        totalTurns: 0,
      });
      const text = msgs.map((m: { content: string }) => m.content).join("\n");
      // 旧路径两者都在（这正是要隔离掉的串味）。
      expect(text).toContain(A_MARK);
      expect(text).toContain(B_MARK);
    } finally {
      world.teardown();
    }
  });
});

describe("WX-BRAIN-REQ-013.B memory_eval 回填校验（AC-013）", () => {
  it("评估全属输入集合 → ok:true", () => {
    const r = verifyMemoryEvalBatch(
      ["m1", "m2"],
      [
        { memoryId: "m1", importance: 5 },
        { memoryId: "m2", importance: 3 },
      ],
    );
    expect(r.ok).toBe(true);
  });

  it("评估含集合外 ID（张冠李戴）→ ok:false", () => {
    const r = verifyMemoryEvalBatch(["m1", "m2"], [{ memoryId: "mX" }]);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("unknown");
  });

  it("重复 memoryId → ok:false", () => {
    const r = verifyMemoryEvalBatch(["m1", "m2"], [{ memoryId: "m1" }, { memoryId: "m1" }]);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("duplicate");
  });

  it("评估条数越界（多于输入）→ ok:false", () => {
    const r = verifyMemoryEvalBatch(["m1"], [{ memoryId: "m1" }, { memoryId: "m1" }]);
    expect(r.ok).toBe(false);
  });

  it("runMemoryEvalWithVerification：首批错配 → 重试 1 次成功 → 采纳第二批", async () => {
    let call = 0;
    const evalFn = async (_ids: readonly string[]) => {
      call++;
      // 第一次返回张冠李戴，第二次正确。
      return call === 1
        ? [{ memoryId: "OUTSIDER", importance: 9 }]
        : [{ memoryId: "m1", importance: 5 }];
    };
    const out = await runMemoryEvalWithVerification(["m1"], evalFn, 1);
    expect(out.degraded).toBe(false);
    expect(out.attempts).toBe(2);
    expect(out.evaluations).toEqual([{ memoryId: "m1", importance: 5 }]);
  });

  it("runMemoryEvalWithVerification：两批都错配 → 降级为空评估（不改记忆），不抛", async () => {
    const evalFn = async (_ids: readonly string[]) => [{ memoryId: "GHOST" }];
    const out = await runMemoryEvalWithVerification(["m1", "m2"], evalFn, 1);
    expect(out.degraded).toBe(true);
    expect(out.evaluations).toEqual([]);
    expect(out.lastReason).toContain("unknown");
  });

  it("runMemoryEvalWithVerification：evalFn 抛错 → 重试后降级空评估，不抛", async () => {
    const evalFn = async (_ids: readonly string[]) => {
      throw new Error("boom");
    };
    const out = await runMemoryEvalWithVerification(["m1"], evalFn, 1);
    expect(out.degraded).toBe(true);
    expect(out.evaluations).toEqual([]);
  });

  it("空输入 → 直接返回空评估、attempts=0", async () => {
    const out = await runMemoryEvalWithVerification([], async () => [], 1);
    expect(out.attempts).toBe(0);
    expect(out.evaluations).toEqual([]);
  });
});
