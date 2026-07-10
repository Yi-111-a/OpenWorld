// test/character-expand.test.ts
// WX-ADDCHAR-REQ-001（spec/032 §1）—— 人设扩写服务：离线路径为主的纯函数/确定性断言，
// 外加一个用注入假 LLMClient 覆盖的在线路径单测（AC-001c 的等价物：不依赖真实网络/key，
// 但仍精确覆盖"非法 factionId 被丢弃、其余字段原样保留"这条规整规则）。

import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { LLMClient } from "../server/src/llm/llm-client.js";
import { expandCharacterBlurb } from "../server/src/services/character-expand.js";

/** 显式构造一个"缺 key"的 LLMClient，强制走离线兜底，不依赖任何环境变量。 */
function offlineClient(): LLMClient {
  return new LLMClient({
    provider: "test-offline",
    baseURL: "http://example.invalid",
    apiKey: "",
    defaultModel: "test-model",
  });
}

describe("WX-ADDCHAR-REQ-001 — expandCharacterBlurb 离线路径", () => {
  const factions = ["faction_merchants", "faction_watch"];

  it("AC-001a — 同一 blurb + 非空 existingFactionIds 两次调用逐字段一致，factionId 属于给定集合", async () => {
    const blurb = "一个走街串巷、脾气暴躁的杂货商人";
    const draft1 = await expandCharacterBlurb({
      blurb,
      existingFactionIds: factions,
      llmClient: offlineClient(),
    });
    const draft2 = await expandCharacterBlurb({
      blurb,
      existingFactionIds: factions,
      llmClient: offlineClient(),
    });

    expect(draft1).toEqual(draft2);
    expect(draft1.factionId).toBeDefined();
    expect(factions).toContain(draft1.factionId);
    expect(draft1.factionReason).toBeTruthy();
    expect(draft1.role).toBeTruthy();
    expect(draft1.personality).toBeTruthy();
    expect(draft1.appearance).toBeTruthy();
    expect(draft1.motivation).toBeTruthy();
    expect(draft1.socialStyle).toBeTruthy();
    expect(draft1.initialMemories.length).toBeGreaterThan(0);
  });

  it("关键词匹配产出不同人设文案（不是固定单一模板）", async () => {
    const merchantDraft = await expandCharacterBlurb({
      blurb: "一个走街串巷的杂货商人",
      existingFactionIds: [],
      llmClient: offlineClient(),
    });
    const guardDraft = await expandCharacterBlurb({
      blurb: "一个值夜的城门守卫",
      existingFactionIds: [],
      llmClient: offlineClient(),
    });

    expect(merchantDraft.role).not.toBe(guardDraft.role);
    expect(merchantDraft.personality).not.toBe(guardDraft.personality);
    expect(merchantDraft.role).toBe("商贩");
    expect(guardDraft.role).toBe("护卫");
  });

  it("未命中任何关键词 → 落到固定通用模板，字段仍完整、不抛错", async () => {
    const draft = await expandCharacterBlurb({
      blurb: "喜欢在河边发呆的人",
      existingFactionIds: [],
      llmClient: offlineClient(),
    });
    expect(draft.role).toBeTruthy();
    expect(draft.personality).toBeTruthy();
    expect(draft.appearance).toBeTruthy();
    expect(draft.motivation).toBeTruthy();
    expect(draft.socialStyle).toBeTruthy();
    expect(draft.initialMemories.length).toBeGreaterThan(0);
  });

  it("AC-001b — existingFactionIds 为空数组 → 输出不含 factionId/factionReason，不抛错", async () => {
    const draft = await expandCharacterBlurb({
      blurb: "一个普普通通的路人",
      existingFactionIds: [],
      llmClient: offlineClient(),
    });
    expect(draft.factionId).toBeUndefined();
    expect(draft.factionReason).toBeUndefined();
    expect("factionId" in draft).toBe(false);
    expect("factionReason" in draft).toBe(false);
  });

  it("哈希选势力对同一 blurb + 同一 existingFactionIds 稳定（不同 blurb 允许选到不同势力）", async () => {
    const idsA = await expandCharacterBlurb({
      blurb: "同一句话",
      existingFactionIds: ["faction_a", "faction_b", "faction_c"],
      llmClient: offlineClient(),
    });
    const idsB = await expandCharacterBlurb({
      blurb: "同一句话",
      existingFactionIds: ["faction_a", "faction_b", "faction_c"],
      llmClient: offlineClient(),
    });
    expect(idsA.factionId).toBe(idsB.factionId);
    expect(["faction_a", "faction_b", "faction_c"]).toContain(idsA.factionId);
  });
});

describe("WX-ADDCHAR-AC-001c — 在线路径：非法 factionId 被丢弃", () => {
  // 这两个用例走 expandCharacterBlurb 的"在线"分支（走 isOfflineLLM(config) === false 那条路，
  // client.call 被 vi.spyOn 整体替身，不发真实网络请求）。显式清掉 WX_OFFLINE，避免它在同
  // 进程/同 worker 内被别的测试文件设为 "1" 时把这两个用例错误地导向离线兜底分支
  // （client.call 的 mock 就永远不会被调用，断言会失败在错误的原因上）。
  const ORIGINAL_OFFLINE = process.env.WX_OFFLINE;
  beforeAll(() => {
    delete process.env.WX_OFFLINE;
  });
  afterAll(() => {
    if (ORIGINAL_OFFLINE === undefined) delete process.env.WX_OFFLINE;
    else process.env.WX_OFFLINE = ORIGINAL_OFFLINE;
  });

  it("LLM 返回一个不存在的 factionId → 规整后该字段（连同 factionReason）被丢弃，其余字段原样保留", async () => {
    const client = new LLMClient({
      provider: "test-online",
      baseURL: "http://example.invalid",
      apiKey: "fake-test-key-not-real",
      defaultModel: "test-model",
    });

    const fakeDraft = {
      role: "神秘旅人",
      personality: "沉默寡言，眼神里藏着心事。",
      appearance: "一身风尘仆仆的行装。",
      motivation: "寻找失落已久的过去。",
      socialStyle: "疏离，不轻易搭话",
      initialMemories: ["曾经历过一场大火，侥幸活了下来。"],
      factionId: "faction_does_not_exist",
      factionReason: "看起来像是他们的人。",
    };

    vi.spyOn(client, "call").mockResolvedValue({
      data: fakeDraft,
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      model: "test-model",
      durationMs: 0,
    });

    const draft = await expandCharacterBlurb({
      blurb: "一个神秘的旅人",
      existingFactionIds: ["faction_merchants", "faction_watch"],
      llmClient: client,
    });

    expect(draft.factionId).toBeUndefined();
    expect(draft.factionReason).toBeUndefined();
    expect(draft.role).toBe(fakeDraft.role);
    expect(draft.personality).toBe(fakeDraft.personality);
    expect(draft.appearance).toBe(fakeDraft.appearance);
    expect(draft.motivation).toBe(fakeDraft.motivation);
    expect(draft.socialStyle).toBe(fakeDraft.socialStyle);
    expect(draft.initialMemories).toEqual(fakeDraft.initialMemories);
  });

  it("LLM 返回一个真实存在的 factionId → 保留", async () => {
    const client = new LLMClient({
      provider: "test-online",
      baseURL: "http://example.invalid",
      apiKey: "fake-test-key-not-real",
      defaultModel: "test-model",
    });

    const fakeDraft = {
      role: "货郎",
      personality: "机灵健谈。",
      appearance: "挑着担子，走街串巷。",
      motivation: "多赚点钱养家。",
      socialStyle: "热情",
      initialMemories: ["年轻时跟着师傅学做买卖。"],
      factionId: "faction_merchants",
      factionReason: "本来就是做买卖的。",
    };

    vi.spyOn(client, "call").mockResolvedValue({
      data: fakeDraft,
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      model: "test-model",
      durationMs: 0,
    });

    const draft = await expandCharacterBlurb({
      blurb: "一个走街串巷的货郎",
      existingFactionIds: ["faction_merchants", "faction_watch"],
      llmClient: client,
    });

    expect(draft.factionId).toBe("faction_merchants");
    expect(draft.factionReason).toBe(fakeDraft.factionReason);
  });
});
