// test/brain-memory-injection.test.ts
//
// WX-BRAIN-REQ-007 / AC-BRAIN-007 — 自主对话注入检索记忆。
//
// stepAiBrain 在发起自主对话前，为发起者经 agent-brain/memory 的 retrieveMemories()
// 检索相关记忆（queryText=受邀者姓名+地点，topK=3，离线关键词降级路径、零网络），映射为
// conversation/prompts 的 RelatedMemory[] 传入 runAutonomousConversation 的 opts.memories，
// 使 buildStartPrompt 的 related-memories 段生效。
//
// 行为级断言（AC-BRAIN-007 四条）：
//  1. 开门 + 发起者存在 ≥1 条与受邀者相关的记忆 → 传给 LLM 替身的首条 system prompt 文本
//     包含 "Here are some related memories" 且含该记忆文本。
//  2. 检索全程零网络（fetch 计数为 0）。
//  3. 发起者无任何记忆 → prompt 不含 related-memories 段。
//  4. 检索抛错（注入抛错的 memoryManager 替身）→ 降级为空列表、不抛、对话照常。
//
// 说明：为让分支“确定性发起对话”，测试注入 decideDeps.llmClient 替身（返回 start_conversation），
// 并临时解除 harness 的 WX_OFFLINE（改走 online decide 分支；替身不触网，fetch 桩仍在位断言零网络）。
// 对话轮由注入的 conversationTurnGenerator 捕获（其入参 AssembledPrompt 即含注入的记忆段）。

import { describe, it, expect, afterEach } from "vitest";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";
// NOTE: server 模块必须在 bootstrapOfflineWorld（其内部 chdir 到 server 后动态 import）之后
// 再动态 import——顶层 static-import 会用错误 cwd 提前计算 CONFIGS_DIR。见 memory/ai-step-sim-wiring。
import type { AssembledPrompt } from "../server/src/agent-brain/conversation/index.js";
import type { stepAiBrain as StepAiBrainFn } from "../server/src/agent-brain/step.js";

async function importStepAiBrain(): Promise<typeof StepAiBrainFn> {
  const mod = await import("../server/src/agent-brain/step.js");
  return mod.stepAiBrain;
}

const GAME_TIME = { day: 1, tick: 10 };
const INITIATOR = "xiaoli";
const INVITEE = "laozhang";
const INVITEE_NAME_MARK = "老张对话记忆标记"; // 记忆文本中的可识别片段

afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

/**
 * 一个只提议 start_conversation 的确定性 decide LLM 替身：
 *  - 发起者（INITIATOR）→ start_conversation 指向 INVITEE；
 *  - 其余角色 → idle（避免开双向会话干扰）。
 * 从 user 消息里解析 selfId（buildDecisionMessages 写入 `You are character <id> at`）。
 * 该替身不触网。
 */
function startConversationDecideDeps() {
  return {
    llmConfig: { apiKey: "unit-test-key" }, // isOfflineLLM=false → 走 online decide 分支
    llmClient: {
      async call<T>(params: {
        messages: { role: string; content: string }[];
      }): Promise<{ data: T }> {
        const user = params.messages.map((m) => m.content).join("\n");
        const m = user.match(/You are character (\S+) at/);
        const selfId = m?.[1] ?? "";
        const data =
          selfId === INITIATOR
            ? { kind: "start_conversation", targetId: INVITEE }
            : { kind: "idle", reason: "unit idle" };
        return { data: data as unknown as T };
      },
    },
  };
}

/** 捕获注入到对话生命周期的每一轮 AssembledPrompt。 */
function capturingTurnGenerator() {
  const prompts: AssembledPrompt[] = [];
  return {
    prompts,
    generate: (prompt: AssembledPrompt): string => {
      prompts.push(prompt);
      return "单元测试台词";
    },
  };
}

function systemTexts(prompts: AssembledPrompt[]): string[] {
  return prompts
    .map((p) => p.messages.find((mm) => mm.role === "system")?.content ?? "")
    .filter((s) => s.length > 0);
}

describe("WX-BRAIN-REQ-007 自主对话注入检索记忆（AC-BRAIN-007）", () => {
  it("1+2: 发起者有相关记忆 → 首条 system prompt 含 related-memories 段与记忆文本；零网络", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      // 解除 offline，使 decide 走 online 替身分支（fetch 桩仍在位；替身不触网）。
      delete process.env.WX_OFFLINE;
      const stepAiBrain = await importStepAiBrain();

      const memoryManager = world.characterManager.memoryManager;
      // 为发起者写一条与受邀者相关的记忆（relatedCharacters 含 INVITEE）。
      memoryManager.addMemory({
        characterId: INITIATOR,
        type: "conversation",
        content: `我与老张在茶馆的往事：${INVITEE_NAME_MARK}。`,
        gameTime: GAME_TIME,
        importance: 6,
        emotionalValence: 1,
        emotionalIntensity: 4,
        relatedCharacters: [INVITEE],
        relatedLocation: "teahouse",
        tags: ["conversation"],
      });

      const cap = capturingTurnGenerator();
      const res = await stepAiBrain([INITIATOR, INVITEE], {
        characterManager: world.characterManager,
        worldManager: world.worldManager,
        decideDeps: startConversationDecideDeps(),
        conversationTurnGenerator: cap.generate,
      });

      expect(res.enabled).toBe(true);
      expect(res.conversed).toContain(INITIATOR);

      const texts = systemTexts(cap.prompts);
      expect(texts.length).toBeGreaterThan(0);
      const joined = texts.join("\n\n");
      // AC-007.1：注入的记忆段出现在首条 system prompt。
      expect(joined).toContain("Here are some related memories");
      expect(joined).toContain(INVITEE_NAME_MARK);

      // AC-007.2：全程零网络。
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("3: 发起者无任何记忆 → prompt 不含 related-memories 段", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      delete process.env.WX_OFFLINE;
      const stepAiBrain = await importStepAiBrain();
      // 内置世界会为每个角色播种初始/背景记忆；清空发起者的全部记忆以复现「无任何记忆」场景。
      // （cache 在 bootstrap 后为空，随后 retrieve 会从空库加载 → []。）
      world.modules.db.getDb().prepare(`DELETE FROM memories WHERE character_id = ?`).run(INITIATOR);

      const cap = capturingTurnGenerator();
      const res = await stepAiBrain([INITIATOR, INVITEE], {
        characterManager: world.characterManager,
        worldManager: world.worldManager,
        decideDeps: startConversationDecideDeps(),
        conversationTurnGenerator: cap.generate,
      });

      expect(res.conversed).toContain(INITIATOR);
      const joined = systemTexts(cap.prompts).join("\n\n");
      expect(joined.length).toBeGreaterThan(0);
      // 无记忆 → 关联记忆段不出现（仅检查发起者作为讲者的首条 start prompt；见下）。
      // 发起者说的第一句是 start 阶段，且此时其 memories 为空 → 不含该段。
      const initiatorStart = cap.prompts[0];
      const initiatorStartText =
        initiatorStart?.messages.find((m) => m.role === "system")?.content ?? "";
      expect(initiatorStartText).toContain("You are 小李, and you just started");
      expect(initiatorStartText).not.toContain("Here are some related memories");
      // 整体也不应出现（受邀者亦无与发起者相关的注入——注入只针对发起者且其记忆已清空）。
      expect(joined).not.toContain("Here are some related memories");
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("4: 检索抛错 → 降级为空记忆、不抛、对话照常进行", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      delete process.env.WX_OFFLINE;
      const stepAiBrain = await importStepAiBrain();

      // 用抛错的 retrieveMemories 覆盖真实 memoryManager（检索失败注入点）。
      const real = world.characterManager.memoryManager;
      const originalRetrieve = real.retrieveMemories.bind(real);
      real.retrieveMemories = () => {
        throw new Error("unit: retrieval blew up");
      };

      const cap = capturingTurnGenerator();
      let threw = false;
      let res: Awaited<ReturnType<typeof stepAiBrain>> | undefined;
      try {
        res = await stepAiBrain([INITIATOR, INVITEE], {
          characterManager: world.characterManager,
          worldManager: world.worldManager,
          decideDeps: startConversationDecideDeps(),
          conversationTurnGenerator: cap.generate,
        });
      } catch {
        threw = true;
      } finally {
        real.retrieveMemories = originalRetrieve;
      }

      // 不抛（大脑失败绝不破坏 tick）。
      expect(threw).toBe(false);
      expect(res?.enabled).toBe(true);
      // 对话照常进行（仍产生轮次），只是没有关联记忆段。
      expect(res?.conversed).toContain(INITIATOR);
      const joined = systemTexts(cap.prompts).join("\n\n");
      expect(joined.length).toBeGreaterThan(0);
      expect(joined).not.toContain("Here are some related memories");
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });
});
