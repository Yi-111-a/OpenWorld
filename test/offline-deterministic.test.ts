import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { LLMClient } from "../server/src/llm/llm-client.js";
import {
  ActionDecisionSchema,
  DialogueTurnSchema,
  DiarySchema,
} from "../server/src/llm/output-schemas.js";
import { chatJSON } from "../orchestrator/src/models/llm-client.mjs";
import { normalizeWorldDesign } from "../orchestrator/src/world-design-utils.mjs";
import { runOfflineSimulation } from "./helpers/world-harness.js";

// WX-HARNESS-REQ-003 / WX-HARNESS-TEST-003 — 离线 provider 替身确定性 + 零网络。
// WX-HARNESS-AC-003：WX_OFFLINE=1 时，世界设计、一次 simulateTick、一次对话生成均
// 返回确定性结果（同输入逐字段一致），且不发任何网络请求（注入式 fetch 断言零调用）；
// 缺 key 不抛、不泄漏。

let prevFetch: typeof globalThis.fetch;
let fetchCalls = 0;

beforeAll(() => {
  process.env.WX_OFFLINE = "1";
});

beforeEach(() => {
  fetchCalls = 0;
  prevFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetchCalls++;
    throw new Error("network is forbidden in offline test");
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = prevFetch;
});

describe("SIMULATION 离线替身：LLMClient.call", () => {
  it("缺 key 构造不抛；reactive_decision 确定性、schema 合法、零 fetch", async () => {
    const client = new LLMClient(); // 无 key，不应抛
    const messages = [{ role: "user" as const, content: "现在该做什么？" }];

    const r1 = await client.call({
      messages,
      schema: ActionDecisionSchema,
      options: { taskType: "reactive_decision" },
    });
    const r2 = await client.call({
      messages,
      schema: ActionDecisionSchema,
      options: { taskType: "reactive_decision" },
    });

    expect(ActionDecisionSchema.safeParse(r1.data).success).toBe(true);
    expect(r1.data).toEqual(r2.data);
    expect(r1.data.actionType).toBe("idle");
    expect(fetchCalls).toBe(0);
  });

  it("对话生成 dialogue_turn 确定性、schema 合法、零 fetch", async () => {
    const client = new LLMClient();
    const messages = [{ role: "user" as const, content: "轮到你说话" }];

    const r1 = await client.call({
      messages,
      schema: DialogueTurnSchema,
      options: { taskType: "dialogue_turn" },
    });
    const r2 = await client.call({
      messages,
      schema: DialogueTurnSchema,
      options: { taskType: "dialogue_turn" },
    });

    expect(DialogueTurnSchema.safeParse(r1.data).success).toBe(true);
    expect(r1.data).toEqual(r2.data);
    expect(fetchCalls).toBe(0);
  });

  it("未显式覆盖的 taskType（diary）走 zod 合成兜底，仍 schema 合法且确定性", async () => {
    const client = new LLMClient();
    const messages = [{ role: "user" as const, content: "写日记" }];

    const r1 = await client.call({
      messages,
      schema: DiarySchema,
      options: { taskType: "diary" },
    });
    const r2 = await client.call({
      messages,
      schema: DiarySchema,
      options: { taskType: "diary" },
    });

    expect(DiarySchema.safeParse(r1.data).success).toBe(true);
    expect(r1.data).toEqual(r2.data);
    expect(fetchCalls).toBe(0);
  });
});

describe("ORCHESTRATOR 离线替身：世界设计 chatJSON", () => {
  it("同输入两次世界设计调用逐字段一致、零 fetch", async () => {
    const messages = [
      { role: "system", content: "你是世界设计师。" },
      { role: "user", content: "设计一个赛博朋克风格的小镇。" },
    ];

    const d1 = await chatJSON(messages, { logStep: "world-design" });
    const d2 = await chatJSON(messages, { logStep: "world-design" });

    expect(d1).toEqual(d2);
    expect((d1 as { offline?: boolean }).offline).toBe(true);
    expect(fetchCalls).toBe(0);
  });

  // WX-STORY-REQ-001 / WX-STORY-AC-001d — 离线占位（缺 factions/worldBlurb/mainQuestChain）
  // 经 normalizeWorldDesign 兜底后，两次运行 factions/worldBlurb/mainQuestChain 逐字段一致，
  // 且全程零网络请求（同一注入式 fetch 断言）。
  it("离线世界设计经 normalizeWorldDesign 兜底后，factions/worldBlurb/mainQuestChain 两次运行逐字段一致、零 fetch", async () => {
    const messages = [
      { role: "system", content: "你是世界设计师。" },
      { role: "user", content: "设计一个赛博朋克风格的小镇，含三位居民。" },
    ];

    const rawA = (await chatJSON(messages, { logStep: "world-design" })) as Record<string, unknown>;
    const rawB = (await chatJSON(messages, { logStep: "world-design" })) as Record<string, unknown>;

    // 离线占位对象本身不含 characters/factions 等字段；补上固定的 characters[] 以
    // 驱动 mainQuestChain/factionAssignment 的确定性分配（worldName 取自离线占位 echoHash，
    // 本身也是确定性的，两次运行相同）。
    const characters = [{ name: "居民A" }, { name: "居民B" }, { name: "居民C" }];
    const designA = normalizeWorldDesign({ ...rawA, worldName: `离线世界_${rawA.echoHash}`, characters });
    const designB = normalizeWorldDesign({ ...rawB, worldName: `离线世界_${rawB.echoHash}`, characters });

    expect(designA.factions).toEqual(designB.factions);
    expect(designA.worldBlurb).toEqual(designB.worldBlurb);
    expect(designA.mainQuestChain).toEqual(designB.mainQuestChain);
    expect(designA.factionAssignment).toEqual(designB.factionAssignment);

    expect(designA.factions.length).toBeGreaterThanOrEqual(2);
    expect(designA.mainQuestChain.length).toBeGreaterThanOrEqual(3);
    expect(fetchCalls).toBe(0);
  });
});

describe("SIMULATION 离线替身：一次 simulateTick", () => {
  it("两次离线 1-tick 运行逐字段一致，且零 fetch", async () => {
    const a = await runOfflineSimulation({ ticks: 1 });
    const b = await runOfflineSimulation({ ticks: 1 });

    expect(a.fetchCalls).toBe(0);
    expect(b.fetchCalls).toBe(0);
    expect(b.events).toEqual(a.events);
    expect(b.characters).toEqual(a.characters);
  });
});
