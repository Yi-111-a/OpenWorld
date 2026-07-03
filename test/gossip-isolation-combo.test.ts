// test/gossip-isolation-combo.test.ts
// spec/021 §3 — WX_MEMORY_ISOLATION × WX_AGENT_BRAIN 四种组合各至少一条烟囱级断言。
// 确定性八卦兜底（finalize 侧）与记忆隔离（turn 生成侧）挂在不同的生成阶段，互不干扰：
// turn 走 isMemoryIsolationEnabled() 分支选择 prompt 组装方式；finalize 走
// isDeterministicGossipEnabled() 决定是否补兜底 hearsay。

import { describe, it, expect } from "vitest";
import type { MemoryEntry } from "../server/src/types/character.js";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

async function runOneExchange(world: Awaited<ReturnType<typeof bootstrapOfflineWorld>>) {
  const gameTime = world.worldManager.getCurrentTime();
  const profiles = world.characterManager.getAllProfiles();
  const [a, b] = profiles;

  world.characterManager.memoryManager.addMemory({
    characterId: a.id,
    type: "observation",
    content: "combo-test-unique-fact",
    gameTime,
    importance: 9,
    emotionalValence: 0,
    emotionalIntensity: 3,
  });
  world.characterManager.memoryManager.clearCache();

  const session = {
    id: "sess-combo",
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

  // 先跑一次 turn 生成（验证 isolation 分支不抛、产出合法 turn）。
  const turn = await world.dialogueGenerator.generateNextTurn({
    session: session as any,
    gameTime,
  });
  expect(turn.turn.content).toBeTruthy();

  session.transcript = [turn.turn];
  session.totalTurns = 1;
  session.endReason = "自然结束";
  (session as any).status = "ending";

  await world.dialogueGenerator.finalizeDialogueSession({ session: session as any, gameTime });
  world.characterManager.memoryManager.clearCache();

  const memoryStore = await import("../server/src/store/memory-store.js");
  const bHearsay = memoryStore
    .getMemoriesByCharacter(b.id)
    .filter((m: MemoryEntry) => m.type === "hearsay");

  return { bHearsayCount: bHearsay.length, fetchCalls: world.getFetchCalls() };
}

describe("WX_MEMORY_ISOLATION × WX_AGENT_BRAIN 四种组合（spec/021 §3）", () => {
  it("关×关：baseline——turn/finalize 均走原路径，finalize 不产生兜底 hearsay", async () => {
    delete process.env.WX_MEMORY_ISOLATION;
    delete process.env.WX_AGENT_BRAIN;
    const world = await bootstrapOfflineWorld();
    try {
      const { bHearsayCount, fetchCalls } = await runOneExchange(world);
      expect(bHearsayCount).toBe(0);
      expect(fetchCalls).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("开×关：isolation 开——turn 走按说话人分次 prompt；finalize 仍不产生兜底 hearsay", async () => {
    process.env.WX_MEMORY_ISOLATION = "1";
    delete process.env.WX_AGENT_BRAIN;
    const world = await bootstrapOfflineWorld();
    try {
      const { bHearsayCount, fetchCalls } = await runOneExchange(world);
      expect(bHearsayCount).toBe(0);
      expect(fetchCalls).toBe(0);
    } finally {
      world.teardown();
      delete process.env.WX_MEMORY_ISOLATION;
    }
  });

  it("关×开：gossip 兜底开——turn 走原共享 prompt；finalize 离线兜底产生带溯源 hearsay", async () => {
    delete process.env.WX_MEMORY_ISOLATION;
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const { bHearsayCount, fetchCalls } = await runOneExchange(world);
      expect(bHearsayCount).toBe(1);
      expect(fetchCalls).toBe(0);
    } finally {
      world.teardown();
      delete process.env.WX_AGENT_BRAIN;
    }
  });

  it("开×开：两开关同时开——turn 按说话人分次 + finalize 离线兜底产生带溯源 hearsay，互不干扰", async () => {
    process.env.WX_MEMORY_ISOLATION = "1";
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const { bHearsayCount, fetchCalls } = await runOneExchange(world);
      expect(bHearsayCount).toBe(1);
      expect(fetchCalls).toBe(0);
    } finally {
      world.teardown();
      delete process.env.WX_MEMORY_ISOLATION;
      delete process.env.WX_AGENT_BRAIN;
    }
  });
});
