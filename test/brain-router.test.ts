// test/brain-router.test.ts
// WX-BRAIN-REQ-010 / WX-BRAIN-AC-010 — provider 适配 + 无状态路由调用。
//
// resolveProviderConfig 是纯函数（不触 DB），可 static-import。
// BrainRouter.call 会构造 LLMClient；deterministic 路径走离线 provider（零网络）——
// 用 bootstrapOfflineWorld 的 fetch 桩断言零网络（避免误触真实网络）。

import { describe, it, expect, afterEach } from "vitest";
import {
  resolveProviderConfig,
  BrainRouter,
} from "../server/src/llm/brain-router.js";
import { normalizeRoutingConfig, deterministicDefaultConfig } from "../server/src/llm/brain-routing.js";
import { DialogueTurnSchema } from "../server/src/llm/output-schemas.js";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

const KEY_ENV = "WX_TEST_DEEPSEEK_KEY";
// 复用既有 schema（离线 provider 对 dialogue_turn 有确定性分支），避免根上下文依赖 zod。
const schema = DialogueTurnSchema;

afterEach(() => {
  delete process.env[KEY_ENV];
});

describe("WX-BRAIN-REQ-010 provider 适配（AC-010）", () => {
  it("deterministic → apiKey 空（触发离线 provider）", () => {
    const cfg = resolveProviderConfig("deterministic", { provider: "deterministic" });
    expect(cfg).not.toBeNull();
    expect(cfg!.apiKey).toBe("");
  });

  it("ollama → baseURL 以 /v1 结尾、非空占位 key（本地无需真实 key，但不被判为离线）", () => {
    const cfg = resolveProviderConfig("ollama", {
      provider: "ollama",
      model: "qwen2.5:7b",
      baseUrl: "http://localhost:11434",
    });
    expect(cfg).not.toBeNull();
    expect(cfg!.baseURL.endsWith("/v1")).toBe(true);
    expect(cfg!.apiKey.length).toBeGreaterThan(0);
    expect(cfg!.defaultModel).toBe("qwen2.5:7b");
  });

  it("ollama baseUrl 已含 /v1 → 不重复追加", () => {
    const cfg = resolveProviderConfig("ollama", {
      provider: "ollama",
      baseUrl: "http://localhost:11434/v1",
    });
    expect(cfg!.baseURL).toBe("http://localhost:11434/v1");
  });

  it("deepseek 有 key → 默认 baseURL + env key", () => {
    process.env[KEY_ENV] = "sk-deepseek-test";
    const cfg = resolveProviderConfig("deepseek", { provider: "deepseek", keyEnv: KEY_ENV });
    expect(cfg).not.toBeNull();
    expect(cfg!.baseURL).toBe("https://api.deepseek.com/v1");
    expect(cfg!.apiKey).toBe("sk-deepseek-test");
    expect(cfg!.defaultModel).toBe("deepseek-chat");
  });

  it("deepseek 缺 key → null（交由 fallback）", () => {
    const cfg = resolveProviderConfig("deepseek", { provider: "deepseek", keyEnv: KEY_ENV });
    expect(cfg).toBeNull();
  });

  it("openai-compatible → 用配置 baseUrl 原样 + env key；缺 key/baseUrl → null", () => {
    process.env[KEY_ENV] = "sk-generic";
    const ok = resolveProviderConfig("openai-compatible", {
      provider: "openai-compatible",
      baseUrl: "https://my.endpoint/v1",
      keyEnv: KEY_ENV,
      model: "my-model",
    });
    expect(ok).not.toBeNull();
    expect(ok!.baseURL).toBe("https://my.endpoint/v1");
    expect(ok!.apiKey).toBe("sk-generic");

    const noBase = resolveProviderConfig("openai-compatible", {
      provider: "openai-compatible",
      keyEnv: KEY_ENV,
    });
    expect(noBase).toBeNull();
  });
});

describe("WX-BRAIN-REQ-010 无状态路由调用（AC-010）", () => {
  it("路由到 deterministic → 零网络 + 返回离线结构化数据 + 同签名结果", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const router = new BrainRouter(deterministicDefaultConfig());
      const res = await router.call({
        messages: [{ role: "user", content: "say something" }],
        schema,
        options: { taskType: "dialogue_turn", characterId: "xiaoli" },
      });
      expect(res.routing.provider).toBe("deterministic");
      expect(typeof res.data.content).toBe("string");
      expect(res.model).toBeDefined();
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("无状态：连续两次 call 传入 client 的 messages 不共享引用、第二次不含第一次历史", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      // 注入一个记录每次收到 messages 的假 tier，用 openai-compatible + 桩 fetch 不触发；
      // 这里改为直接断言 router 每次对 messages 做浅拷贝：捕获传给底层 client 的数组。
      const captured: unknown[][] = [];
      const router = new BrainRouter(deterministicDefaultConfig());
      // monkey-patch getClient：对返回的（可能被缓存复用的）client 只包裹一次 call。
      const anyRouter = router as unknown as {
        getClient: (c: unknown) => { call: (p: { messages: unknown[] }) => Promise<unknown> };
      };
      const origGetClient = anyRouter.getClient.bind(router);
      const wrapped = new WeakSet<object>();
      anyRouter.getClient = (c: unknown) => {
        const client = origGetClient(c);
        if (!wrapped.has(client as object)) {
          wrapped.add(client as object);
          const origCall = client.call.bind(client);
          client.call = async (p: { messages: unknown[] }) => {
            captured.push(p.messages);
            return origCall(p);
          };
        }
        return client;
      };

      const opts = { taskType: "dialogue_turn" as const };
      await router.call({ messages: [{ role: "user", content: "first" }], schema, options: opts });
      await router.call({ messages: [{ role: "user", content: "second" }], schema, options: opts });

      expect(captured.length).toBe(2);
      // 不共享引用。
      expect(captured[0]).not.toBe(captured[1]);
      // 第二次不含第一次的内容（无会话累积）。
      const secondText = JSON.stringify(captured[1]);
      expect(secondText).toContain("second");
      expect(secondText).not.toContain("first");
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("配置档位缺 key（deepseek）→ 沿 fallbackChain 降到 deterministic，零网络", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      // configured=deepseek 无 key → resolveProviderConfig 返回 null（连 fetch 都不发）→ 直接降级。
      const cfg = normalizeRoutingConfig({
        tiers: { deliberate: { provider: "deepseek", keyEnv: KEY_ENV, model: "deepseek-chat" } },
        taskOverrides: { dialogue_turn: "deliberate" },
        fallbackChain: ["configured", "deterministic"],
      });
      const router = new BrainRouter(cfg);
      const res = await router.call({
        messages: [{ role: "user", content: "hi" }],
        schema,
        options: { taskType: "dialogue_turn" },
      });
      expect(res.routing.provider).toBe("deterministic");
      expect(res.routing.degraded).toBe(true);
      // deepseek 无 key → 未触网；deterministic 离线 → 未触网。
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });
});
