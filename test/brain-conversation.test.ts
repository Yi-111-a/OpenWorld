// test/brain-conversation.test.ts
// WX-BRAIN-REQ-002 / WX-BRAIN-AC-002 — autonomous conversation lifecycle.
//
// Behaviour-level assertions:
//  1. FSM advances invited → walkingOver → participating → left (pure, deterministic).
//  2. A run produces ≥2 and ≤8 turns and ends.
//  3. Conversation END writes ONE memory for BOTH parties (relatedCharacters includes
//     the other), verified against a REAL WorldX memoryManager (bootstrapped offline).
//  4. Controlled characters are never pulled in as candidates/participants.
//  5. Offline determinism: same seed + same input → identical transcript & memories.
//  6. Ported prompt strings are reproduced verbatim from AI Town.
//
// Offline-safe: no LLM turn generator injected → deterministic placeholder path.

import { describe, it, expect } from "vitest";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";
import {
  runAutonomousConversation,
  findConversationCandidate,
  createConversation,
  stepConversation,
  shouldLeave,
  recordTurn,
  requestLeave,
  MAX_CONVERSATION_MESSAGES,
  INVITE_ACCEPT_PROBABILITY,
  buildStartPrompt,
  buildContinuePrompt,
  buildLeavePrompt,
  type ConversationParticipant,
  type RunConversationOptions,
} from "../server/src/agent-brain/conversation/index.js";

const GAME_TIME = { day: 1, tick: 10 };
const NOW = 1_700_000_000_000;

function participant(
  id: string,
  overrides: Partial<ConversationParticipant> = {},
): ConversationParticipant {
  return {
    id,
    name: id,
    mapId: null,
    x: 0,
    y: 0,
    identity: `${id} 的身份设定`,
    plan: `与人友好交流`,
    ...overrides,
  };
}

/** A fake in-memory memory writer for pure-unit assertions. */
function fakeMemory() {
  const rows: any[] = [];
  return {
    rows,
    addMemory(params: any) {
      rows.push(params);
      return params;
    },
  };
}

function baseOpts(
  gen?: RunConversationOptions["generateTurn"],
): RunConversationOptions {
  return {
    initiator: participant("alice", { x: 0, y: 0 }),
    invitee: participant("bob", { x: 1, y: 0 }),
    gameTime: GAME_TIME,
    nowMs: NOW,
    location: "main_area",
    acceptRoll: 0, // < 0.8 → accepted
    distanceAfterWalk: 0, // adjacent → participating
    generateTurn: gen,
  };
}

describe("WX-BRAIN-REQ-002 自主对话生命周期", () => {
  it("FSM 纯函数推进 invited → walkingOver → participating（确定性）", () => {
    let s = createConversation("alice", "bob");
    expect(s.status).toBe("invited");

    // acceptRoll 0 < 0.8 → 接受 → walkingOver
    s = stepConversation(s, { acceptRoll: 0, distance: 5, inviteeIsHuman: false });
    expect(s.status).toBe("walkingOver");

    // 距离仍远 → 保持 walkingOver
    s = stepConversation(s, { acceptRoll: 0, distance: 5, inviteeIsHuman: false });
    expect(s.status).toBe("walkingOver");

    // 距离足够近 → participating
    s = stepConversation(s, { acceptRoll: 0, distance: 0.5, inviteeIsHuman: false });
    expect(s.status).toBe("participating");
  });

  it("邀请被拒（roll ≥ 0.8 且非人类）→ status 变 left，不进入对话", () => {
    let s = createConversation("alice", "bob");
    s = stepConversation(s, {
      acceptRoll: INVITE_ACCEPT_PROBABILITY + 0.05,
      distance: 0,
      inviteeIsHuman: false,
    });
    expect(s.status).toBe("left");
    expect(s.endReason).toBe("invite_rejected");
  });

  it("人类被邀请始终接受（inviteeIsHuman=true）", () => {
    let s = createConversation("alice", "human");
    s = stepConversation(s, { acceptRoll: 0.99, distance: 0, inviteeIsHuman: true });
    expect(s.status).toBe("walkingOver");
  });

  it("shouldLeave 在到达 MAX_CONVERSATION_MESSAGES(8) 时为真", () => {
    let s = createConversation("alice", "bob");
    s = stepConversation(s, { acceptRoll: 0, distance: 0, inviteeIsHuman: false });
    s = stepConversation(s, { acceptRoll: 0, distance: 0, inviteeIsHuman: false });
    expect(s.status).toBe("participating");
    expect(shouldLeave(s)).toBe(false);
    for (let i = 0; i < MAX_CONVERSATION_MESSAGES; i++) s = recordTurn(s);
    expect(shouldLeave(s)).toBe(true);
    s = requestLeave(s);
    expect(s.status).toBe("left");
  });

  it("一段离线对话产生 ≥2 且 ≤8 轮后结束（有界）", async () => {
    const mem = fakeMemory();
    const outcome = await runAutonomousConversation(baseOpts(), mem);

    expect(outcome.started).toBe(true);
    expect(outcome.finalStatus).toBe("left");
    expect(outcome.transcript.length).toBeGreaterThanOrEqual(2);
    expect(outcome.transcript.length).toBeLessThanOrEqual(MAX_CONVERSATION_MESSAGES);
    // 说话者交替
    const speakers = outcome.transcript.map((t) => t.speaker);
    expect(speakers[0]).toBe("alice");
    expect(speakers[1]).toBe("bob");
  });

  it("对话结束为双方各写一条对话记忆（relatedCharacters 含对方）", async () => {
    const mem = fakeMemory();
    const outcome = await runAutonomousConversation(baseOpts(), mem);

    expect(outcome.memoriesWritten).toHaveLength(2);
    expect(mem.rows).toHaveLength(2);

    const alice = mem.rows.find((r) => r.characterId === "alice");
    const bob = mem.rows.find((r) => r.characterId === "bob");
    expect(alice).toBeDefined();
    expect(bob).toBeDefined();

    expect(alice.type).toBe("conversation");
    expect(bob.type).toBe("conversation");
    expect(alice.relatedCharacters).toContain("bob");
    expect(bob.relatedCharacters).toContain("alice");
  });

  it("邀请被拒 → 不产生任何记忆", async () => {
    const mem = fakeMemory();
    const outcome = await runAutonomousConversation(
      { ...baseOpts(), acceptRoll: 0.9 },
      mem,
    );
    expect(outcome.started).toBe(false);
    expect(outcome.memoriesWritten).toHaveLength(0);
    expect(mem.rows).toHaveLength(0);
  });

  it("被控角色不被作为候选拉入（findConversationCandidate 排除）", () => {
    const self = participant("alice", { x: 0, y: 0 });
    const near = participant("bob", { x: 1, y: 0 });
    const far = participant("carol", { x: 10, y: 0 });

    // bob（最近）被标记为被控 → 应选 carol
    const chosen = findConversationCandidate({
      self,
      others: [near, far],
      controlledIds: ["bob"],
      nowMs: NOW,
    });
    expect(chosen?.id).toBe("carol");

    // 被控角色本身不作为发起主体
    const asSelf = findConversationCandidate({
      self,
      others: [near],
      controlledIds: ["alice"],
      nowMs: NOW,
    });
    expect(asSelf).toBeNull();
  });

  it("候选选择遵守每对冷却（PLAYER_CONVERSATION_COOLDOWN）与同图约束", () => {
    const self = participant("alice", { x: 0, y: 0, mapId: "m1" });
    const cooldownPeer = participant("bob", { x: 1, y: 0, mapId: "m1" });
    const otherMap = participant("dave", { x: 2, y: 0, mapId: "m2" });
    const fresh = participant("carol", { x: 5, y: 0, mapId: "m1" });

    const chosen = findConversationCandidate({
      self,
      others: [cooldownPeer, otherMap, fresh],
      controlledIds: [],
      nowMs: NOW,
      // bob 刚聊过（在冷却内），dave 跨图 → 只有 carol 合格
      pairCooldown: (a, b) =>
        (a === "alice" && b === "bob") || (a === "bob" && b === "alice")
          ? NOW - 1000
          : null,
    });
    expect(chosen?.id).toBe("carol");
  });

  it("离线确定性：同输入两次调用 → transcript 与记忆逐字段一致", async () => {
    const m1 = fakeMemory();
    const m2 = fakeMemory();
    const a = await runAutonomousConversation(baseOpts(), m1);
    const b = await runAutonomousConversation(baseOpts(), m2);

    expect(a.transcript).toEqual(b.transcript);
    expect(m1.rows).toEqual(m2.rows);
  });

  it("注入 LLM turn 生成器时使用其输出；抛错时降级为占位且不崩", async () => {
    const memOk = fakeMemory();
    const okOutcome = await runAutonomousConversation(
      baseOpts(() => "自定义台词"),
      memOk,
    );
    expect(okOutcome.transcript.every((t) => t.content === "自定义台词")).toBe(true);

    const memThrow = fakeMemory();
    const throwOutcome = await runAutonomousConversation(
      baseOpts(() => {
        throw new Error("llm down");
      }),
      memThrow,
    );
    // 未抛出、仍有界完成、仍写双方记忆
    expect(throwOutcome.started).toBe(true);
    expect(throwOutcome.memoriesWritten).toHaveLength(2);
    expect(throwOutcome.transcript.length).toBeGreaterThanOrEqual(2);
  });

  it("移植的三条 prompt 逐字保留 AI Town 文本", () => {
    const data = {
      player: { id: "alice", name: "Alice" },
      otherPlayer: { id: "bob", name: "Bob" },
      agent: { identity: "an explorer", plan: "make a friend" },
      otherAgent: { identity: "a baker", plan: "sell bread" },
      lastConversation: null,
      conversationStarted: new Date(NOW),
      now: new Date(NOW),
      memories: [{ description: "a shared memory", mentionsOther: true }],
    };

    const start = buildStartPrompt(data).messages[0].content;
    expect(start).toContain(
      "You are Alice, and you just started a conversation with Bob.",
    );
    expect(start).toContain("About you: an explorer");
    expect(start).toContain("Your goals for the conversation: make a friend");
    expect(start).toContain("About Bob: a baker");
    expect(start).toContain(
      "Here are some related memories in decreasing relevance order:",
    );
    expect(start).toContain(" - a shared memory");
    expect(start).toContain(
      "Be sure to include some detail or question about a previous conversation in your greeting.",
    );
    expect(start).toContain("Alice to Bob:");

    const cont = buildContinuePrompt(data, []).messages[0].content;
    expect(cont).toContain(
      "You are Alice, and you're currently in a conversation with Bob.",
    );
    expect(cont).toContain(
      `DO NOT greet them again. Do NOT use the word "Hey" too often. Your response should be brief and within 200 characters.`,
    );

    const leave = buildLeavePrompt(data, []).messages[0].content;
    // verbatim upstream typo "leave the question"
    expect(leave).toContain(
      "You've decided to leave the question and would like to politely tell them you're leaving the conversation.",
    );
    expect(leave).toContain(
      "How would you like to tell them that you're leaving? Your response should be brief and within 200 characters.",
    );
  });

  it("经真实 WorldX memoryManager.addMemory 落库：双方记忆可检索到对方", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const memoryManager = world.characterManager.memoryManager;
      const initiator = participant("xiaoli", { name: "小李" });
      const invitee = participant("laozhang", { name: "老张" });

      const outcome = await runAutonomousConversation(
        {
          initiator,
          invitee,
          gameTime: GAME_TIME,
          nowMs: NOW,
          location: "main_area",
        },
        memoryManager,
      );

      expect(outcome.started).toBe(true);
      expect(outcome.memoriesWritten).toHaveLength(2);

      // 双方记忆真的落库（relatedCharacterIds 检索命中对方）
      const xiaoliMem = memoryManager.retrieveMemories({
        characterId: "xiaoli",
        currentTime: GAME_TIME,
        contextKeywords: [],
        relatedCharacterIds: ["laozhang"],
        topK: 10,
      });
      const laozhangMem = memoryManager.retrieveMemories({
        characterId: "laozhang",
        currentTime: GAME_TIME,
        contextKeywords: [],
        relatedCharacterIds: ["xiaoli"],
        topK: 10,
      });

      expect(
        xiaoliMem.some(
          (m: any) =>
            m.type === "conversation" && m.relatedCharacters.includes("laozhang"),
        ),
      ).toBe(true);
      expect(
        laozhangMem.some(
          (m: any) =>
            m.type === "conversation" && m.relatedCharacters.includes("xiaoli"),
        ),
      ).toBe(true);

      // 该 tick 中没有网络请求（离线）
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });
});
