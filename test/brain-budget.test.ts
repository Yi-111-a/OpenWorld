// test/brain-budget.test.ts
// WX-BRAIN-REQ-011 / WX-BRAIN-AC-011 — 预算守卫 + fallbackChain 逐级降。
//
// 用 planRouting（纯规划，不触网）确定性地断言预算/降级选择；用一个端到端 call 证明
// 降级到 deterministic 后真的产生离线结果、零网络、不抛。注入 getCostFn 驱动预算判定。

import { describe, it, expect, afterEach } from "vitest";
import { BrainRouter } from "../server/src/llm/brain-router.js";
import { normalizeRoutingConfig } from "../server/src/llm/brain-routing.js";
import { DialogueTurnSchema } from "../server/src/llm/output-schemas.js";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

const KEY_ENV = "WX_TEST_BUDGET_KEY";
const schema = DialogueTurnSchema;

afterEach(() => {
  delete process.env[KEY_ENV];
});

function deepseekWorld() {
  return normalizeRoutingConfig({
    tiers: { chat: { provider: "deepseek", keyEnv: KEY_ENV, model: "deepseek-chat" } },
    taskOverrides: { dialogue_turn: "chat" },
    budget: { dailyYuanCap: 5, onExceed: "degrade" },
    fallbackChain: ["configured", "deterministic"],
  });
}

describe("WX-BRAIN-REQ-011 预算守卫（AC-011）", () => {
  it("未超预算 + 有 key → planRouting 选配置 provider（deepseek），未标记超预算降级", () => {
    process.env[KEY_ENV] = "sk-has-key";
    const router = new BrainRouter(deepseekWorld());
    const { firstProvider, decision } = router.planRouting("dialogue_turn", null, () => 0);
    expect(firstProvider).toBe("deepseek");
    expect(decision.degraded).toBe(false);
    expect(decision.reason).not.toContain("cap");
  });

  it("花费 ≥ cap 且 degrade → 跳过 configured（deepseek），落 fallback 第一个可用（deterministic）", () => {
    process.env[KEY_ENV] = "sk-has-key";
    const router = new BrainRouter(deepseekWorld());
    const { firstProvider, decision } = router.planRouting("dialogue_turn", null, () => 6);
    expect(firstProvider).toBe("deterministic");
    expect(decision.degraded).toBe(true);
    expect(decision.reason).toContain("cap");
  });

  it("配置档位无 key → planRouting 跳过 deepseek 落 deterministic 并标记降级", () => {
    // KEY_ENV 未设置 → deepseek 不可用。
    const router = new BrainRouter(deepseekWorld());
    const { firstProvider, decision } = router.planRouting("dialogue_turn", null, () => 0);
    expect(firstProvider).toBe("deterministic");
    expect(decision.degraded).toBe(true);
  });

  it("onExceed=block → 即便花费远超预算也不跳过 configured（block 语义）", () => {
    process.env[KEY_ENV] = "sk-has-key";
    const cfg = normalizeRoutingConfig({
      tiers: { chat: { provider: "deepseek", keyEnv: KEY_ENV, model: "deepseek-chat" } },
      taskOverrides: { dialogue_turn: "chat" },
      budget: { dailyYuanCap: 1, onExceed: "block" },
      fallbackChain: ["configured", "deterministic"],
    });
    const router = new BrainRouter(cfg);
    const { firstProvider, decision } = router.planRouting("dialogue_turn", null, () => 99);
    expect(firstProvider).toBe("deepseek");
    expect(decision.reason).not.toContain("cap");
  });

  it("端到端：超预算 → call 降级到 deterministic，产生离线结果，零网络，不抛", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      process.env[KEY_ENV] = "sk-has-key";
      const router = new BrainRouter(deepseekWorld());
      let threw = false;
      let res;
      try {
        res = await router.call(
          { messages: [{ role: "user", content: "x" }], schema, options: { taskType: "dialogue_turn" } },
          () => 6, // 超预算 → 跳过 deepseek（不触网）→ deterministic
        );
      } catch {
        threw = true;
      }
      expect(threw).toBe(false);
      expect(res!.routing.provider).toBe("deterministic");
      expect(res!.routing.degraded).toBe(true);
      expect(res!.routing.reason).toContain("cap");
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("预算判定为纯读：deterministic 调用 cost=0 不写 llm_call_logs（getDailyCost 前后不变）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      // 与 harness 动态 import 的同一 file URL → 共享同一 DB 单例。
      const { getDailyCost } = await import("../server/src/llm/cost-tracker.js");
      const before = getDailyCost();
      const router = new BrainRouter(normalizeRoutingConfig({ tiers: { chat: { provider: "deterministic" } } }));
      await router.call({
        messages: [{ role: "user", content: "x" }],
        schema,
        options: { taskType: "dialogue_turn" },
      });
      const after = getDailyCost();
      // deterministic 记账 cost=0（logResult 仍写一行，但 cost 为 0）→ 花费不增。
      expect(after).toBe(before);
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });
});
