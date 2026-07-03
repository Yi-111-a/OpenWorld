// test/gossip-prefix.test.ts
// WX-GOSSIP-REQ-003 / WX-GOSSIP-AC-003 — "听说"保真前缀（防幻觉当事实）。

import { describe, it, expect } from "vitest";
import type { MemoryEntry } from "../server/src/types/character.js";
import { formatHearsayContent } from "../server/src/agent-brain/memory/gossip.js";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

describe("formatHearsayContent (WX-GOSSIP-AC-003)", () => {
  it("未带前缀 → 添加「听说，」前缀", () => {
    expect(formatHearsayContent("老周昨晚喝多了")).toBe("听说，老周昨晚喝多了");
  });

  it("已带「听说」前缀 → 原样返回（幂等）", () => {
    expect(formatHearsayContent("听说老周昨晚喝多了")).toBe("听说老周昨晚喝多了");
    expect(formatHearsayContent("听说，老周昨晚喝多了")).toBe("听说，老周昨晚喝多了");
  });

  it("已带「据说」前缀 → 原样返回（幂等）", () => {
    expect(formatHearsayContent("据说老周昨晚喝多了")).toBe("据说老周昨晚喝多了");
  });

  it("前后有空白 → trim 后判断", () => {
    expect(formatHearsayContent("  听说老周昨晚喝多了  ")).toBe("听说老周昨晚喝多了");
  });

  it("再次调用已格式化的结果 → 不重复前缀", () => {
    const once = formatHearsayContent("老周昨晚喝多了");
    const twice = formatHearsayContent(once);
    expect(twice).toBe(once);
  });
});

describe("finalize 写入的 hearsay 均带前缀 (WX-GOSSIP-AC-003)", () => {
  it("LLM 在线路径产生的 hearsayGenerated 写入前被统一加前缀", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const memoryStore = await import("../server/src/store/memory-store.js");
      const { DialogueGenerator } = await import(
        "../server/src/simulation/dialogue-generator.js"
      );
      const gameTime = world.worldManager.getCurrentTime();
      const profiles = world.characterManager.getAllProfiles();
      const [a, b] = profiles;

      const stub = {
        async call(params: { options: { taskType: string } }) {
          if (params.options.taskType === "dialogue_finalize") {
            return {
              data: {
                memoriesGenerated: { [a.id]: "聊了几句", [b.id]: "聊了几句" },
                // 故意不带"听说"前缀，验证写入侧强制纠正。
                hearsayGenerated: { [b.id]: "老周昨晚喝多了" },
                tags: ["deterministic"],
                endReason: "确定性收尾",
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
        id: "sess-prefix",
        participants: [a.id, b.id] as [string, string],
        location: world.characterManager.getState(a.id).location,
        startedAt: gameTime,
        lastUpdatedAt: gameTime,
        status: "ending",
        nextSpeaker: b.id,
        transcript: [{ speaker: a.id, content: "跟你说件事。" }],
        turnsThisTick: 1,
        totalTurns: 1,
        initiatorId: a.id,
        motivation: "分享消息",
        endReason: "自然结束",
        tags: [],
      };

      await gen.finalizeDialogueSession({ session: session as any, gameTime });

      const bHearsay = memoryStore
        .getMemoriesByCharacter(b.id)
        .filter((m: MemoryEntry) => m.type === "hearsay");
      expect(bHearsay.length).toBe(1);
      expect(
        bHearsay[0].content.startsWith("听说") || bHearsay[0].content.startsWith("据说"),
      ).toBe(true);
    } finally {
      world.teardown();
    }
  });
});

describe("buildDialogueContext 组装的 hearsay 文本带前缀 (WX-GOSSIP-AC-003)", () => {
  it("getRecentHearsay 检索出的原文未带前缀 → context.hearsayA/B 文本中带前缀", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const gameTime = world.worldManager.getCurrentTime();
      const profiles = world.characterManager.getAllProfiles();
      const [a, b] = profiles;

      // 手写一条未带前缀的旧式 hearsay（模拟历史数据/未过滤路径写入）。
      world.characterManager.memoryManager.addMemory({
        characterId: a.id,
        type: "hearsay",
        content: "码头新来了一艘商船-PREFIX-CHECK",
        gameTime,
        importance: 6,
        emotionalValence: 0,
        emotionalIntensity: 2,
        relatedCharacters: [b.id],
      });
      world.characterManager.memoryManager.clearCache();

      const gen: any = world.dialogueGenerator;
      const session = {
        id: "sess-ctx",
        participants: [a.id, b.id] as [string, string],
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
      };

      const context = gen.buildDialogueContext(session, gameTime);
      expect(context.hearsayA).toContain("码头新来了一艘商船-PREFIX-CHECK");
      // 从组装文本中提取包含该标记的那一行，断言其以"听说"或"据说"开头（去掉行首的 "- "）。
      const line = context.hearsayA
        .split("\n")
        .find((l: string) => l.includes("PREFIX-CHECK"))!
        .replace(/^-\s*/, "");
      expect(line.startsWith("听说") || line.startsWith("据说")).toBe(true);
    } finally {
      world.teardown();
    }
  });
});
