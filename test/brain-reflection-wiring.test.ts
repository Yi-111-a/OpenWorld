// test/brain-reflection-wiring.test.ts
//
// WX-BRAIN-REQ-008 / AC-BRAIN-008 — 反思接入 tick（门控 WX_AGENT_BRAIN）。
//
// stepAiBrain 门控内为每个本 tick 有动作的非被控 NPC 做反思检查：取该 NPC 自上一条 tags 含
// "brain_reflection" 的记忆之后的全部新记忆为 statements；shouldReflect（累计 importance>500）
// 为真才反思。离线/确定性（无 reflectionClient）→ reflect(statements,[]) → insights 为空 → 不写。
// 在线（注入 reflectionClient）→ 每条 insight 经 memoryManager.addMemory 写回 type:"reflection"、
// tags 含 "brain_reflection"、importance=7。
//
// 行为级断言（AC-BRAIN-008 三条）：
//  1. 累计 importance ≤500 → 不触发（reflectionClient 零调用）；>500 → 触发（被调用）。
//  2. 在线替身路径：insight 写回记忆，tags 含 "brain_reflection"，可被再次检索到。
//  3. 关门/离线：零新增记忆（离线即使 >500 也不写；关门整步早返回）。
//
// 说明：复用 memory-injection 测试的“确定性发起对话”手法让 NPC 本 tick 有动作，从而进入反思分支。

import { describe, it, expect, afterEach } from "vitest";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";
// server 模块须在 bootstrap（内部 chdir）之后动态 import。见 memory/ai-step-sim-wiring。
import type { ReflectionStatement } from "../server/src/agent-brain/memory/index.js";
import type { stepAiBrain as StepAiBrainFn } from "../server/src/agent-brain/step.js";

async function importStepAiBrain(): Promise<typeof StepAiBrainFn> {
  const mod = await import("../server/src/agent-brain/step.js");
  return mod.stepAiBrain;
}

const GAME_TIME = { day: 1, tick: 10 };
const INITIATOR = "xiaoli";
const INVITEE = "laozhang";
const BRAIN_REFLECTION_TAG = "brain_reflection";

afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

/** 确定性 decide 替身：INITIATOR → start_conversation(INVITEE)，其余 → idle。不触网。 */
function startConversationDecideDeps() {
  return {
    llmConfig: { apiKey: "unit-test-key" },
    llmClient: {
      async call<T>(params: {
        messages: { role: string; content: string }[];
      }): Promise<{ data: T }> {
        const user = params.messages.map((m) => m.content).join("\n");
        const selfId = user.match(/You are character (\S+) at/)?.[1] ?? "";
        const data =
          selfId === INITIATOR
            ? { kind: "start_conversation", targetId: INVITEE }
            : { kind: "idle", reason: "unit idle" };
        return { data: data as unknown as T };
      },
    },
  };
}

/** 计数型 reflectionClient 替身：记录调用次数，返回给定 raw 反思输出。 */
function countingReflectionClient(rawFactory: (s: ReflectionStatement[]) => unknown) {
  const calls: { characterId: string; count: number }[] = [];
  return {
    calls,
    get callCount() {
      return calls.length;
    },
    reflect(params: { characterId: string; name: string; statements: ReflectionStatement[] }) {
      calls.push({ characterId: params.characterId, count: params.statements.length });
      return rawFactory(params.statements);
    },
  };
}

/** 为某角色写 count 条 importance 分的记忆（用于跨越/不跨越 500 门槛）。 */
function seedMemories(memoryManager: any, characterId: string, count: number, importance: number) {
  for (let i = 0; i < count; i++) {
    memoryManager.addMemory({
      characterId,
      type: "experience",
      content: `${characterId} 的经历记忆 #${i}`,
      gameTime: GAME_TIME,
      importance,
      emotionalValence: 0,
      emotionalIntensity: 3,
      relatedCharacters: [],
      relatedLocation: "teahouse",
      tags: ["experience"],
    });
  }
}

function reflectionMemories(memoryManager: any, characterId: string) {
  return memoryManager
    .getRecentMemories(characterId, 500)
    .filter((m: any) => m.type === "reflection" && (m.tags ?? []).includes(BRAIN_REFLECTION_TAG));
}

describe("WX-BRAIN-REQ-008 反思接入 tick（AC-BRAIN-008）", () => {
  it("1a: 累计 importance ≤阈值(150, WX-PLAN-REQ-008) → 不触发（reflectionClient 零调用、零写回）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      delete process.env.WX_OFFLINE;
      const stepAiBrain = await importStepAiBrain();
      const mm = world.characterManager.memoryManager;
      // 2 × 40 = 80 ≤ 150（加上对话记忆 importance 5 仍 < 150）。
      seedMemories(mm, INITIATOR, 2, 40);

      const client = countingReflectionClient(() => [
        { insight: "不该被写入", statementIds: [0] },
      ]);

      const res = await stepAiBrain([INITIATOR, INVITEE], {
        characterManager: world.characterManager,
        worldManager: world.worldManager,
        decideDeps: startConversationDecideDeps(),
        reflectionClient: client,
      });

      expect(res.conversed).toContain(INITIATOR);
      // 门未过 → 客户端零调用、零写回。
      expect(client.callCount).toBe(0);
      expect(res.reflectionsWritten).toBe(0);
      expect(reflectionMemories(mm, INITIATOR)).toHaveLength(0);
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("1b+2: 累计 importance >500 → 触发；在线 insight 写回 reflection/brain_reflection 且可再检索", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      delete process.env.WX_OFFLINE;
      const stepAiBrain = await importStepAiBrain();
      const mm = world.characterManager.memoryManager;
      // 3 × 200 = 600 > 500。
      seedMemories(mm, INITIATOR, 3, 200);

      const before = reflectionMemories(mm, INITIATOR).length;

      // 客户端返回两条有效 insight（statementIds 指向真实索引 0）。
      const client = countingReflectionClient(() => [
        { insight: "小李领悟一：与人为善", statementIds: [0] },
        { insight: "小李领悟二：勿因忙碌失了本心", statementIds: [1] },
      ]);

      const res = await stepAiBrain([INITIATOR, INVITEE], {
        characterManager: world.characterManager,
        worldManager: world.worldManager,
        decideDeps: startConversationDecideDeps(),
        reflectionClient: client,
      });

      expect(res.conversed).toContain(INITIATOR);
      // 门已过 → 客户端被调用（针对 INITIATOR）。
      expect(client.calls.some((c) => c.characterId === INITIATOR)).toBe(true);
      // 两条 insight 写回。
      expect(res.reflectionsWritten).toBe(2);

      const after = reflectionMemories(mm, INITIATOR);
      expect(after.length - before).toBe(2);
      // 写回记忆的属性：type=reflection、含 brain_reflection tag、importance=7。
      for (const m of after) {
        expect(m.type).toBe("reflection");
        expect(m.tags).toContain(BRAIN_REFLECTION_TAG);
        expect(m.importance).toBe(7);
      }
      // 可被再次检索到（关键词命中 insight 文本）。
      const retrieved = mm.retrieveMemories({
        characterId: INITIATOR,
        currentTime: GAME_TIME,
        contextKeywords: ["领悟"],
        topK: 10,
      });
      expect(
        retrieved.some(
          (m: any) => m.type === "reflection" && (m.tags ?? []).includes(BRAIN_REFLECTION_TAG),
        ),
      ).toBe(true);

      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("2b: 已有 brain_reflection 记忆后，只消费其后的新记忆（tag 隔离，不重复触发）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      delete process.env.WX_OFFLINE;
      const stepAiBrain = await importStepAiBrain();
      const mm = world.characterManager.memoryManager;
      // 先写一批 >500 的旧记忆（day1），再写一条 brain_reflection 边界记忆于「更晚的游戏时间」（day2），
      // 使边界唯一地成为最新一条 → 其后没有任何新记忆（本 tick 的对话记忆写在 day1，位于边界之前）。
      seedMemories(mm, INITIATOR, 3, 200);
      mm.addMemory({
        characterId: INITIATOR,
        type: "reflection",
        content: "旧的反思边界",
        gameTime: { day: 2, tick: 0 }, // 晚于所有 day1 记忆 → 边界唯一最新
        importance: 7,
        emotionalValence: 0,
        emotionalIntensity: 3,
        relatedCharacters: [],
        relatedLocation: "teahouse",
        tags: ["reflection", BRAIN_REFLECTION_TAG],
      });

      // 边界之后只有对话记忆（importance 5）远不足 500 → 本次不应再触发。
      const client = countingReflectionClient(() => [{ insight: "不该触发", statementIds: [0] }]);
      const res = await stepAiBrain([INITIATOR, INVITEE], {
        characterManager: world.characterManager,
        worldManager: world.worldManager,
        decideDeps: startConversationDecideDeps(),
        reflectionClient: client,
      });

      expect(res.conversed).toContain(INITIATOR);
      // 边界后累计不足 → 未触发。
      expect(client.calls.some((c) => c.characterId === INITIATOR)).toBe(false);
      expect(res.reflectionsWritten).toBe(0);
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("3a: 离线（无 reflectionClient）即使 >500 也零写回；不调用 LLM", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      delete process.env.WX_OFFLINE;
      const stepAiBrain = await importStepAiBrain();
      const mm = world.characterManager.memoryManager;
      seedMemories(mm, INITIATOR, 3, 200); // >500

      const before = reflectionMemories(mm, INITIATOR).length;
      const res = await stepAiBrain([INITIATOR, INVITEE], {
        characterManager: world.characterManager,
        worldManager: world.worldManager,
        decideDeps: startConversationDecideDeps(),
        // 无 reflectionClient → 离线路径：reflect(statements, []) → insights 空 → 零写。
      });

      expect(res.conversed).toContain(INITIATOR);
      expect(res.reflectionsWritten).toBe(0);
      expect(reflectionMemories(mm, INITIATOR).length).toBe(before);
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("3b: 门控关 → 整步早返回、零新增反思记忆", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const world = await bootstrapOfflineWorld();
    try {
      const stepAiBrain = await importStepAiBrain();
      const mm = world.characterManager.memoryManager;
      seedMemories(mm, INITIATOR, 3, 200); // >500，但门关不应触发

      const client = countingReflectionClient(() => [{ insight: "x", statementIds: [0] }]);
      const res = await stepAiBrain([INITIATOR, INVITEE], {
        characterManager: world.characterManager,
        worldManager: world.worldManager,
        decideDeps: startConversationDecideDeps(),
        reflectionClient: client,
      });

      // 门关：早返回、零动作、客户端零调用、零写回。
      expect(res.enabled).toBe(false);
      expect(client.callCount).toBe(0);
      expect(res.reflectionsWritten).toBe(0);
      expect(reflectionMemories(mm, INITIATOR)).toHaveLength(0);
    } finally {
      world.teardown();
    }
  });
});
