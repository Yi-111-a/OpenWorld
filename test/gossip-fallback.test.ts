// test/gossip-fallback.test.ts
// WX-GOSSIP-REQ-001 / WX-GOSSIP-AC-001 — 确定性八卦兜底纯函数 + finalize 接线。

import { describe, it, expect } from "vitest";
import type { MemoryEntry } from "../server/src/types/character.js";
import {
  pickGossipCandidate,
  buildFallbackHearsay,
  runDeterministicGossipExchange,
  isEquivalentContent,
} from "../server/src/agent-brain/memory/gossip.js";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

function mem(partial: Partial<MemoryEntry> & { id: string; content: string }): MemoryEntry {
  return {
    id: partial.id,
    characterId: partial.characterId ?? "npc_x",
    type: partial.type ?? "observation",
    content: partial.content,
    gameDay: partial.gameDay ?? 1,
    gameTick: partial.gameTick ?? 0,
    importance: partial.importance ?? 5,
    emotionalValence: partial.emotionalValence ?? 0,
    emotionalIntensity: partial.emotionalIntensity ?? 2,
    relatedCharacters: partial.relatedCharacters ?? [],
    relatedLocation: partial.relatedLocation ?? "",
    relatedObjects: partial.relatedObjects ?? [],
    tags: partial.tags ?? [],
    decayFactor: partial.decayFactor ?? 1,
    accessCount: partial.accessCount ?? 0,
    isLongTerm: partial.isLongTerm ?? false,
    sourceCharacterId: partial.sourceCharacterId,
    viaCharacterId: partial.viaCharacterId,
    generation: partial.generation,
  };
}

describe("isEquivalentContent (WX-GOSSIP-AC-001)", () => {
  it("完全相同（含大小写/空白差异）→ true", () => {
    expect(isEquivalentContent("老周昨晚喝多了", "老周昨晚喝多了")).toBe(true);
    expect(isEquivalentContent("Old Zhou drank too much", "old zhou   drank too much")).toBe(true);
  });

  it("一方带听说前缀、去除后与另一方相等 → true", () => {
    expect(isEquivalentContent("听说，老周昨晚喝多了", "老周昨晚喝多了")).toBe(true);
    expect(isEquivalentContent("老周昨晚喝多了", "据说老周昨晚喝多了")).toBe(true);
  });

  it("内容不同 → false", () => {
    expect(isEquivalentContent("老周昨晚喝多了", "小李丢了钱包")).toBe(false);
  });
});

describe("pickGossipCandidate (WX-GOSSIP-AC-001)", () => {
  it("选出 importance 最高且对方未持有的记忆", () => {
    const mine = [
      mem({ id: "m1", content: "小李丢了钱包", importance: 3 }),
      mem({ id: "m2", content: "老周昨晚喝多了", importance: 8 }),
    ];
    const theirs: MemoryEntry[] = [];
    const picked = pickGossipCandidate(mine, theirs);
    expect(picked?.id).toBe("m2");
  });

  it("对方已持有等价内容的记忆被跳过，选次高", () => {
    const mine = [
      mem({ id: "m1", content: "小李丢了钱包", importance: 3 }),
      mem({ id: "m2", content: "老周昨晚喝多了", importance: 8 }),
    ];
    const theirs = [mem({ id: "t1", content: "听说，老周昨晚喝多了", importance: 1 })];
    const picked = pickGossipCandidate(mine, theirs);
    expect(picked?.id).toBe("m1");
  });

  it("对方已知晓全部 → null", () => {
    const mine = [mem({ id: "m1", content: "小李丢了钱包", importance: 3 })];
    const theirs = [mem({ id: "t1", content: "小李丢了钱包", importance: 1 })];
    expect(pickGossipCandidate(mine, theirs)).toBeNull();
  });

  it("我方无记忆 → null", () => {
    expect(pickGossipCandidate([], [])).toBeNull();
  });

  it("并列 importance 时按 id 字典序稳定排序（确定性打破平局）", () => {
    const mine = [
      mem({ id: "zzz", content: "B", importance: 5 }),
      mem({ id: "aaa", content: "A", importance: 5 }),
    ];
    const picked1 = pickGossipCandidate(mine, []);
    const picked2 = pickGossipCandidate([...mine].reverse(), []);
    // 无论输入数组顺序如何，稳定排序结果一致（都应选 id 字典序最小的 "aaa"）。
    expect(picked1?.id).toBe("aaa");
    expect(picked2?.id).toBe("aaa");
  });
});

describe("buildFallbackHearsay / runDeterministicGossipExchange (WX-GOSSIP-AC-001)", () => {
  it("产出的内容带听说前缀且溯源为一手转述", () => {
    const speakerMemories = [mem({ id: "m1", content: "河边发现了旧船", importance: 7 })];
    const result = buildFallbackHearsay({
      speakerId: "npc_a",
      speakerMemories,
      listenerMemories: [],
    });
    expect(result).not.toBeNull();
    expect(result!.content.startsWith("听说") || result!.content.startsWith("据说")).toBe(true);
    expect(result!.sourceCharacterId).toBe("npc_a");
    expect(result!.viaCharacterId).toBe("npc_a");
    expect(result!.generation).toBe(1);
  });

  it("找不到候选 → null，不抛", () => {
    const result = buildFallbackHearsay({
      speakerId: "npc_a",
      speakerMemories: [],
      listenerMemories: [],
    });
    expect(result).toBeNull();
  });

  it("是纯函数：同输入 → 逐字节同输出", () => {
    const a = { id: "npc_a", memories: [mem({ id: "m1", content: "河边发现了旧船", importance: 7 })] };
    const b = { id: "npc_b", memories: [mem({ id: "m2", content: "米铺涨价了", importance: 6 })] };
    const r1 = runDeterministicGossipExchange({ worldSeed: "seed-1", gameDay: 3, a, b });
    const r2 = runDeterministicGossipExchange({ worldSeed: "seed-1", gameDay: 3, a, b });
    expect(r1).toEqual(r2);
  });

  it("双方各自把对方未持有的记忆讲给对方（互换）", () => {
    const a = { id: "npc_a", memories: [mem({ id: "m1", content: "河边发现了旧船", importance: 7 })] };
    const b = { id: "npc_b", memories: [mem({ id: "m2", content: "米铺涨价了", importance: 6 })] };
    const result = runDeterministicGossipExchange({ worldSeed: "seed-1", gameDay: 3, a, b });
    expect(result.toA?.sourceCharacterId).toBe("npc_b"); // a 听到的来自 b
    expect(result.toB?.sourceCharacterId).toBe("npc_a"); // b 听到的来自 a
  });
});

describe("finalize 接线 (WX-GOSSIP-AC-001) — WX_AGENT_BRAIN 门控", () => {
  it("门控关（默认）→ 离线 finalize 不产生兜底 hearsay，行为与现状一致", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const world = await bootstrapOfflineWorld();
    try {
      const memoryStore = await import("../server/src/store/memory-store.js");
      const gameTime = world.worldManager.getCurrentTime();
      const profiles = world.characterManager.getAllProfiles();
      const [a, b] = profiles;

      // 给 a 一条高重要性记忆，确保若兜底被误触发会产生可观察的 hearsay。
      world.characterManager.memoryManager.addMemory({
        characterId: a.id,
        type: "observation",
        content: "河边发现了旧船-GOSSIP-GATE-OFF",
        gameTime,
        importance: 9,
        emotionalValence: 0,
        emotionalIntensity: 3,
      });

      const session = {
        id: "sess-gate-off",
        participants: [a.id, b.id] as [string, string],
        location: world.characterManager.getState(a.id).location,
        startedAt: gameTime,
        lastUpdatedAt: gameTime,
        status: "ending",
        nextSpeaker: b.id,
        transcript: [{ speaker: a.id, content: "你好。" }],
        turnsThisTick: 1,
        totalTurns: 1,
        initiatorId: a.id,
        motivation: "打个招呼",
        endReason: "自然结束",
        tags: [],
      };

      await world.dialogueGenerator.finalizeDialogueSession({ session: session as any, gameTime });

      const bMemories = memoryStore.getMemoriesByCharacter(b.id);
      const hearsay = bMemories.filter((m: MemoryEntry) => m.type === "hearsay");
      expect(hearsay.length).toBe(0);
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
      delete process.env.WX_AGENT_BRAIN;
    }
  });

  it("门控开 + 离线（LLM 无 hearsayGenerated）→ 双方各获 1 条带溯源、带听说前缀的 hearsay", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const memoryStore = await import("../server/src/store/memory-store.js");
      const gameTime = world.worldManager.getCurrentTime();
      const profiles = world.characterManager.getAllProfiles();
      const [a, b] = profiles;

      world.characterManager.memoryManager.addMemory({
        characterId: a.id,
        type: "observation",
        content: "河边发现了旧船-GOSSIP-GATE-ON-A",
        gameTime,
        importance: 9,
        emotionalValence: 0,
        emotionalIntensity: 3,
      });
      world.characterManager.memoryManager.addMemory({
        characterId: b.id,
        type: "observation",
        content: "米铺涨价了-GOSSIP-GATE-ON-B",
        gameTime,
        importance: 9,
        emotionalValence: 0,
        emotionalIntensity: 3,
      });
      world.characterManager.memoryManager.clearCache();

      const session = {
        id: "sess-gate-on",
        participants: [a.id, b.id] as [string, string],
        location: world.characterManager.getState(a.id).location,
        startedAt: gameTime,
        lastUpdatedAt: gameTime,
        status: "ending",
        nextSpeaker: b.id,
        transcript: [{ speaker: a.id, content: "你好。" }],
        turnsThisTick: 1,
        totalTurns: 1,
        initiatorId: a.id,
        motivation: "打个招呼",
        endReason: "自然结束",
        tags: [],
      };

      await world.dialogueGenerator.finalizeDialogueSession({ session: session as any, gameTime });
      world.characterManager.memoryManager.clearCache();

      const bHearsay = memoryStore
        .getMemoriesByCharacter(b.id)
        .filter((m: MemoryEntry) => m.type === "hearsay");
      expect(bHearsay.length).toBe(1);
      expect(bHearsay[0].content).toContain("河边发现了旧船-GOSSIP-GATE-ON-A");
      expect(bHearsay[0].content.startsWith("听说") || bHearsay[0].content.startsWith("据说")).toBe(true);
      expect(bHearsay[0].sourceCharacterId).toBe(a.id);
      expect(bHearsay[0].generation).toBe(1);

      const aHearsay = memoryStore
        .getMemoriesByCharacter(a.id)
        .filter((m: MemoryEntry) => m.type === "hearsay");
      expect(aHearsay.length).toBe(1);
      expect(aHearsay[0].content).toContain("米铺涨价了-GOSSIP-GATE-ON-B");
      expect(aHearsay[0].sourceCharacterId).toBe(b.id);

      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
      delete process.env.WX_AGENT_BRAIN;
    }
  });

  it("源记忆自带的传播 tag（如 god/whisper 打的 tag）透传进兜底生成的 hearsay 记忆（回归：扩散端点依赖 tags 精确匹配）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const memoryStore = await import("../server/src/store/memory-store.js");
      const gameTime = world.worldManager.getCurrentTime();
      const profiles = world.characterManager.getAllProfiles();
      const [a, b] = profiles;
      const PROPAGATION_TAG = "event:tag-propagation-regression";

      // 模拟 god/whisper 注入一条带传播 tag 的记忆（god.ts 的 whisper 端点即走此路径打 tags）。
      world.characterManager.memoryManager.addMemory({
        characterId: a.id,
        type: "observation",
        content: "村口老槐树下埋着一坛好酒-TAG-PROP",
        gameTime,
        importance: 9,
        emotionalValence: 0,
        emotionalIntensity: 4,
        tags: ["god", "whisper", PROPAGATION_TAG],
      });
      world.characterManager.memoryManager.clearCache();

      const session = {
        id: "sess-tag-prop",
        participants: [a.id, b.id] as [string, string],
        location: world.characterManager.getState(a.id).location,
        startedAt: gameTime,
        lastUpdatedAt: gameTime,
        status: "ending",
        nextSpeaker: b.id,
        transcript: [{ speaker: a.id, content: "你好。" }],
        turnsThisTick: 1,
        totalTurns: 1,
        initiatorId: a.id,
        motivation: "打个招呼",
        endReason: "自然结束",
        tags: [],
      };

      await world.dialogueGenerator.finalizeDialogueSession({ session: session as any, gameTime });
      world.characterManager.memoryManager.clearCache();

      const bHearsay = memoryStore
        .getMemoriesByCharacter(b.id)
        .find((m: MemoryEntry) => m.type === "hearsay" && m.content.includes("TAG-PROP"));
      expect(bHearsay).toBeDefined();
      // 回归断言：传播 tag 必须出现在新写入的 hearsay 记忆 tags 中，否则
      // GET /api/diffusion/:tag 的按 tag 精确匹配在第一跳就会漏掉这条记录。
      expect(bHearsay!.tags).toContain(PROPAGATION_TAG);
    } finally {
      world.teardown();
      delete process.env.WX_AGENT_BRAIN;
    }
  });

  it("同一对参与者、同一 gameDay、同一记忆快照重复 finalize（新会话）→ 不重复产生等价 hearsay（对方已知晓）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const memoryStore = await import("../server/src/store/memory-store.js");
      const gameTime = world.worldManager.getCurrentTime();
      const profiles = world.characterManager.getAllProfiles();
      const [a, b] = profiles;

      world.characterManager.memoryManager.addMemory({
        characterId: a.id,
        type: "observation",
        content: "河边发现了旧船-DEDUP",
        gameTime,
        importance: 9,
        emotionalValence: 0,
        emotionalIntensity: 3,
      });
      world.characterManager.memoryManager.clearCache();

      const makeSession = (id: string) => ({
        id,
        participants: [a.id, b.id] as [string, string],
        location: world.characterManager.getState(a.id).location,
        startedAt: gameTime,
        lastUpdatedAt: gameTime,
        status: "ending",
        nextSpeaker: b.id,
        transcript: [{ speaker: a.id, content: "你好。" }],
        turnsThisTick: 1,
        totalTurns: 1,
        initiatorId: a.id,
        motivation: "打个招呼",
        endReason: "自然结束",
        tags: [],
      });

      await world.dialogueGenerator.finalizeDialogueSession({
        session: makeSession("sess-1") as any,
        gameTime,
      });
      world.characterManager.memoryManager.clearCache();
      await world.dialogueGenerator.finalizeDialogueSession({
        session: makeSession("sess-2") as any,
        gameTime,
      });
      world.characterManager.memoryManager.clearCache();

      const bHearsay = memoryStore
        .getMemoriesByCharacter(b.id)
        .filter((m: MemoryEntry) => m.type === "hearsay" && m.content.includes("河边发现了旧船-DEDUP"));
      // 第二次 finalize 时 b 已持有等价内容 → pickGossipCandidate 应返回 null，不重复写入。
      expect(bHearsay.length).toBe(1);
    } finally {
      world.teardown();
      delete process.env.WX_AGENT_BRAIN;
    }
  });
});
