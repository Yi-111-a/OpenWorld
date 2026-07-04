// test/brain-online-deps.test.ts
// 收口回归：simulation-engine.ts 调用 stepAiBrain 时此前从未传 decideDeps /
// conversationTurnGenerator / reflectionClient / dailyPlanClient，导致大脑自身的决策
// /对话/反思/日计划永远走离线确定性兜底——即使服务端整体在线跑（真实 key）。真机复
// 现：在线服务两个游戏日后，酒吧派对的自主对话事件全是离线占位台词（"说来也巧，我
// 也这么想"），尽管同一时段 dialogue_turn/reactive_decision 等 LLM 调用全部成功——
// 那些成功调用来自另一套并行的上游 DecisionMaker/DialogueGenerator 系统，不是大脑。
//
// 本测试对 brain-online-deps.ts 的四个工厂函数做纯单元级验证（不boot整个引擎）：
// - 离线（WX_OFFLINE=1 或无 key）→ 全部返回 undefined（与改动前的调用点行为逐字节一致）。
// - 在线（有 key，WX_OFFLINE 未设置）→ 返回真实适配器，且真的把 prompt 转给 llmClient.call
//   并把结果映射回调用方期望的形状。

import { describe, it, expect, afterEach } from "vitest";
import {
  isBrainOnline,
  buildDecideDeps,
  buildConversationTurnGenerator,
  buildReflectionClient,
  buildDailyPlanClient,
} from "../server/src/simulation/brain-online-deps.js";
import type { LLMConfig } from "../server/src/types/llm.js";

const OFFLINE_CONFIG: LLMConfig = {
  provider: "openai-compatible",
  baseURL: "https://api.deepseek.com/v1",
  apiKey: "",
  defaultModel: "deepseek-chat",
};

const ONLINE_CONFIG: LLMConfig = {
  provider: "openai-compatible",
  baseURL: "https://api.deepseek.com/v1",
  apiKey: "sk-test-not-real",
  defaultModel: "deepseek-chat",
};

/** Minimal duck-typed LLMClient stand-in: only `.getConfig()` + `.call()` are used. */
function fakeClient(config: LLMConfig, callImpl?: (params: unknown) => Promise<unknown>) {
  const calls: unknown[] = [];
  return {
    calls,
    client: {
      getConfig: () => config,
      call: async (params: unknown) => {
        calls.push(params);
        if (callImpl) return callImpl(params);
        throw new Error("fakeClient: no callImpl provided");
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any,
  };
}

afterEach(() => {
  delete process.env.WX_OFFLINE;
});

describe("brain-online-deps — 离线门控（改动前行为的逐字节基线）", () => {
  it("isBrainOnline: 无 key → false；有 key 但 WX_OFFLINE=1 → false", () => {
    const { client: offlineClient } = fakeClient(OFFLINE_CONFIG);
    expect(isBrainOnline(offlineClient)).toBe(false);

    process.env.WX_OFFLINE = "1";
    const { client: onlineButForced } = fakeClient(ONLINE_CONFIG);
    expect(isBrainOnline(onlineButForced)).toBe(false);
  });

  it("四个工厂离线时全部返回 undefined（与调用点此前完全不传等价）", () => {
    const { client } = fakeClient(OFFLINE_CONFIG);
    expect(buildDecideDeps(client)).toBeUndefined();
    expect(buildConversationTurnGenerator(client)).toBeUndefined();
    expect(buildReflectionClient(client)).toBeUndefined();
    expect(buildDailyPlanClient(client)).toBeUndefined();
  });
});

describe("brain-online-deps — 在线时真的接上 LLM（回归的核心断言）", () => {
  it("isBrainOnline: 有 key 且 WX_OFFLINE 未设置 → true", () => {
    const { client } = fakeClient(ONLINE_CONFIG);
    expect(isBrainOnline(client)).toBe(true);
  });

  it("buildDecideDeps 在线时返回同一个 client + 其自身 config", () => {
    const { client } = fakeClient(ONLINE_CONFIG);
    const deps = buildDecideDeps(client);
    expect(deps).toBeDefined();
    expect(deps!.llmClient).toBe(client);
    expect(deps!.llmConfig).toBe(ONLINE_CONFIG);
  });

  it("buildConversationTurnGenerator 在线时把 AssembledPrompt 转给 llmClient.call 并回传真实文本（不是离线占位）", async () => {
    const { client, calls } = fakeClient(ONLINE_CONFIG, async () => ({
      data: { content: "老周：这周末酒吧办霓虹之夜，你可得来！" },
    }));
    const gen = buildConversationTurnGenerator(client);
    expect(gen).toBeDefined();

    const prompt = {
      messages: [{ role: "system" as const, content: "sys" }, { role: "user" as const, content: "usr" }],
      stop: ["\n"],
      lastPrompt: "老周 to 苏姐:",
    };
    const text = await gen!(prompt);

    expect(text).toBe("老周：这周末酒吧办霓虹之夜，你可得来！");
    expect(text).not.toContain("说来也巧");
    expect(calls).toHaveLength(1);
    const sent = calls[0] as { messages: { role: string; content: string }[]; options: { taskType: string } };
    // 原始 AssembledPrompt 消息原样保留在前（AI-Town 人设/记忆上下文不能丢），
    // 只在末尾追加一条本模块自己的 JSON 格式指令（回归修复：显式告知输出形状）。
    expect(sent.messages.slice(0, prompt.messages.length)).toEqual(prompt.messages);
    expect(sent.messages.length).toBe(prompt.messages.length + 1);
    expect(sent.messages.at(-1)?.content).toContain(prompt.lastPrompt);
    expect(sent.messages.at(-1)?.content).toContain('"content"');
    expect(sent.options.taskType).toBe("brain_conversation_turn");
  });

  it("buildReflectionClient 在线时返回解析后的洞察数组（schema 包在顶层 object 里，不是裸数组）", async () => {
    const { client } = fakeClient(ONLINE_CONFIG, async () => ({
      data: { insights: [{ insight: "老周很在乎街区情报", statementIds: [0, 1] }] },
    }));
    const reflectionClient = buildReflectionClient(client);
    expect(reflectionClient).toBeDefined();

    const raw = await reflectionClient!.reflect({
      characterId: "npc_1",
      name: "老周",
      statements: [
        { description: "今天卖了很多酒", importance: 4 },
        { description: "听说码头有生面孔", importance: 7 },
      ],
    });
    expect(raw).toEqual([{ insight: "老周很在乎街区情报", statementIds: [0, 1] }]);
  });

  it("buildDailyPlanClient 在线时返回个性化的 items 数组", async () => {
    const { client } = fakeClient(ONLINE_CONFIG, async () => ({
      data: {
        items: [
          { period: "evening", plan: "在酒吧筹备霓虹之夜", motivation: "招揽街坊", location: "老周酒吧" },
        ],
      },
    }));
    const planClient = buildDailyPlanClient(client);
    expect(planClient).toBeDefined();

    const out = await planClient!.personalize({
      characterId: "npc_1",
      role: "酒吧老板",
      gameDay: 15,
      template: { items: [{ period: "evening", plan: "开门营业", motivation: "养家糊口", location: "老周酒吧" }] },
      allowedLocations: ["老周酒吧"],
    });
    expect(out).toEqual({
      items: [{ period: "evening", plan: "在酒吧筹备霓虹之夜", motivation: "招揽街坊", location: "老周酒吧" }],
    });
  });
});
