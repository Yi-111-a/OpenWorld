// test/gossip-repeat-guard.test.ts
// WX-GOSSIP-REQ-004 / WX-GOSSIP-AC-004 — 近似重复检测（防复读）。

import { describe, it, expect } from "vitest";
import {
  isNearRepeat,
  normalizeForRepeatCheck,
  shouldForceWindDown,
} from "../server/src/agent-brain/memory/gossip.js";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

describe("isNearRepeat (WX-GOSSIP-AC-004)", () => {
  it("候选与最近句子仅标点/语气词差异 → true", () => {
    const recent = ["今天天气真不错啊。"];
    expect(isNearRepeat("今天天气真不错啊！", recent)).toBe(true);
  });

  it("语义不同的正常对话 → false", () => {
    const recent = ["今天天气真不错啊。"];
    expect(isNearRepeat("你昨天去哪儿了？", recent)).toBe(false);
  });

  it("空 recent 列表 → false", () => {
    expect(isNearRepeat("随便说点什么", [])).toBe(false);
  });

  it("完全相同字符串 → true", () => {
    expect(isNearRepeat("我们走吧", ["我们走吧"])).toBe(true);
  });

  it("阈值边界：构造 bigram 相似度恰好在阈值上下的字符串对，验证两个分支均可达", () => {
    // "abcdefghij" 归一化后 bigram：ab,bc,cd,de,ef,fg,gh,hi,ij（9 个，长度10）。
    const base = "abcdefghij";
    // 高相似：只改动末尾 1 个字符 → 交集 8/9，Dice = 2*8/(9+9) = 0.888... >= 0.86 → true
    const highSim = "abcdefghik";
    expect(isNearRepeat(highSim, [base], 0.86)).toBe(true);

    // 低相似：改动多个字符，交集大幅下降 → Dice < 0.86 → false
    const lowSim = "abcxyzghij";
    const normBase = normalizeForRepeatCheck(base);
    const normLow = normalizeForRepeatCheck(lowSim);
    // sanity：确认归一化没有影响这两个纯字母串
    expect(normBase).toBe(base);
    expect(normLow).toBe(lowSim);
    expect(isNearRepeat(lowSim, [base], 0.86)).toBe(false);
  });
});

describe("normalizeForRepeatCheck (WX-GOSSIP-AC-004)", () => {
  it("折叠空白、去首尾标点、转小写", () => {
    expect(normalizeForRepeatCheck("  Hello,   World!  ")).toBe("hello, world");
    expect(normalizeForRepeatCheck("今天天气真好。")).toBe("今天天气真好");
  });
});

describe("shouldForceWindDown (WX-GOSSIP-AC-004)", () => {
  it("白名单 tags 含 offline → 即使内容完全相同也返回 false（不误伤离线占位台词）", () => {
    const transcript = [
      { speaker: "npc_a", content: "……（离线占位台词）" },
      { speaker: "npc_a", content: "……（离线占位台词）" },
    ];
    const result = shouldForceWindDown(
      "npc_a",
      "……（离线占位台词）",
      transcript,
      ["offline"],
    );
    expect(result).toBe(false);
  });

  it("白名单 tags 含 deterministic → 同样不误伤", () => {
    const transcript = [{ speaker: "npc_a", content: "老规矩，先聊到这里。" }];
    const result = shouldForceWindDown(
      "npc_a",
      "老规矩，先聊到这里。",
      transcript,
      ["deterministic"],
    );
    expect(result).toBe(false);
  });

  it("非白名单、命中最近 6 句内高相似 → true", () => {
    const transcript = [
      { speaker: "npc_a", content: "今天天气真不错啊。" },
      { speaker: "npc_b", content: "是啊，风也挺舒服。" },
    ];
    const result = shouldForceWindDown(
      "npc_a",
      "今天天气真不错啊！",
      transcript,
      [],
    );
    expect(result).toBe(true);
  });

  it("只看同一 speaker 的最近 6 条，超出窗口的不计入", () => {
    const farRepeat = { speaker: "npc_a", content: "老话题重复内容测试字符串" };
    const filler = Array.from({ length: 6 }, (_, i) => ({
      speaker: "npc_a",
      content: `填充话题第${i}句完全不同的内容`,
    }));
    const transcript = [farRepeat, ...filler];
    const result = shouldForceWindDown(
      "npc_a",
      "老话题重复内容测试字符串",
      transcript,
      [],
    );
    expect(result).toBe(false);
  });
});

describe("generateNextTurn 集成 (WX-GOSSIP-AC-004)", () => {
  it("stub LLM 连续返回相同 content → 触发复读检测，shouldContinue=false 且 endReason 含「重复」", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { DialogueGenerator } = await import(
        "../server/src/simulation/dialogue-generator.js"
      );
      const gameTime = world.worldManager.getCurrentTime();
      const profiles = world.characterManager.getAllProfiles();
      const [a, b] = profiles;

      const REPEATED_LINE = "我们再聊聊天气吧。";
      const stub = {
        async call(params: { options: { taskType: string; characterId?: string } }) {
          if (params.options.taskType === "dialogue_turn") {
            return {
              data: {
                speaker: params.options.characterId,
                content: REPEATED_LINE,
                shouldContinue: true,
                tags: [],
              },
              usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
              model: "stub",
              durationMs: 0,
            };
          }
          throw new Error("unexpected taskType");
        },
      };

      const gen = new DialogueGenerator(
        stub as any,
        world.promptBuilder,
        world.characterManager,
        world.worldManager,
      );

      const session = {
        id: "sess-repeat",
        participants: [a.id, b.id] as [string, string],
        location: world.characterManager.getState(a.id).location,
        startedAt: gameTime,
        lastUpdatedAt: gameTime,
        status: "active",
        nextSpeaker: a.id,
        transcript: [
          { speaker: a.id, content: REPEATED_LINE },
          { speaker: b.id, content: "是啊。" },
        ],
        turnsThisTick: 2,
        totalTurns: 2,
        initiatorId: a.id,
        motivation: "闲聊",
        tags: [],
      };

      const result = await gen.generateNextTurn({ session: session as any, gameTime });
      expect(result.shouldContinue).toBe(false);
      expect(result.endReason).toContain("重复");
    } finally {
      world.teardown();
    }
  });
});
