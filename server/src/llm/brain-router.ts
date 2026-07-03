// server/src/llm/brain-router.ts
// WX-BRAIN-REQ-010/011 — provider 适配 + 无状态路由 + 预算守卫 + fallbackChain 逐级降。
//
// 在既有 LLMClient.call 接口「下面」插一层：按 (taskType, npcId) 解析档位 → provider →
// 构造对应 LLMConfig（deepseek / openai 兼容 / ollama /v1 / deterministic）→ 复用既有 LLMClient。
// 调用方（decision-maker / dialogue-generator / sandbox 等）用 BrainRouter.call 即可 drop-in 替换。
//
// provider 家族 → 端点/鉴权 的映射思路 ported from ai-town convex/util/llm.ts (MIT)：
//   - Ollama 走 OpenAI 兼容 /v1/chat/completions、本地无需 key；
//   - deepseek/自定义端点走 OpenAI 兼容 + Bearer key。
// 我们把 provider 选择从 env 换成 worldDir 路由表 + 预算/降级链。
//
// 红线：
//   - 无状态：每次 call 独立组 messages，绝不复用 session / 累积历史（记忆隔离第一道墙）。
//   - 永不抛：任何 provider 不可用/失败逐级降，最终必达 deterministic（离线确定性替身）。
//   - LLM 只产结构化「意图/文本」，永不直接改权威状态（WX-SEC-REQ-001）。

import type { ZodSchema } from "zod";
import { LLMClient } from "./llm-client.js";
import type { Message } from "./prompt-builder.js";
import { getDailyCost } from "./cost-tracker.js";
import {
  loadBrainRouting,
  resolveTier,
  deterministicDefaultConfig,
} from "./brain-routing.js";
import type {
  BrainRoutingConfig,
  BrainTierSpec,
  BrainProvider,
  BrainFallbackStep,
  BrainRoutingDecision,
} from "../types/brain-routing.js";
import type { LLMConfig, LLMCallOptions, LLMCallResult } from "../types/index.js";

const DEEPSEEK_DEFAULT_BASE_URL = "https://api.deepseek.com/v1";
const OLLAMA_DEFAULT_BASE_URL = "http://localhost:11434/v1";

/** 读环境变量取 key；空/缺失 → undefined。 */
function readKeyEnv(keyEnv?: string): string | undefined {
  if (!keyEnv) return undefined;
  const v = process.env[keyEnv];
  return v && v.trim().length > 0 ? v.trim() : undefined;
}

/**
 * 把一个档位规格解析为 LLMConfig（可直接喂给 LLMClient）。
 * 返回 null 表示该 provider 当前不可用（例如缺 key）——交由 fallbackChain 处理。
 *
 * deterministic → apiKey="" 触发既有 offline-provider（零网络、确定性）。
 */
export function resolveProviderConfig(
  provider: BrainProvider,
  spec: BrainTierSpec,
): LLMConfig | null {
  switch (provider) {
    case "deterministic":
      return {
        provider: "deterministic",
        baseURL: "",
        apiKey: "", // 空 key → isOfflineLLM=true → 离线确定性替身
        defaultModel: spec.model ?? "deterministic",
      };

    case "ollama": {
      // 本地 Ollama：OpenAI 兼容 /v1，无需 key。ported from ai-town (MIT)：ollama 无 apiKey。
      const baseURL = ensureV1(spec.baseUrl ?? OLLAMA_DEFAULT_BASE_URL);
      return {
        provider: "ollama",
        baseURL,
        // 关键：ollama 用非空占位 key，避免被 isOfflineLLM 误判为离线。
        apiKey: "ollama",
        defaultModel: spec.model ?? "qwen2.5:7b",
      };
    }

    case "deepseek": {
      const apiKey = readKeyEnv(spec.keyEnv ?? "DEEPSEEK_API_KEY");
      if (!apiKey) return null; // 无 key → 不可用，走 fallback
      return {
        provider: "deepseek",
        baseURL: spec.baseUrl ?? DEEPSEEK_DEFAULT_BASE_URL,
        apiKey,
        defaultModel: spec.model ?? "deepseek-chat",
      };
    }

    case "openai-compatible": {
      const apiKey = readKeyEnv(spec.keyEnv);
      if (!spec.baseUrl || !apiKey) return null; // 缺 baseUrl / key → 不可用
      return {
        provider: "openai-compatible",
        baseURL: spec.baseUrl,
        apiKey,
        defaultModel: spec.model ?? "gpt-4o-mini",
      };
    }

    default:
      return null;
  }
}

function ensureV1(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  return /\/v1$/.test(trimmed) ? trimmed : `${trimmed}/v1`;
}

/** 把 fallbackChain 的一步（configured/具体 provider）解析为「provider + 该用哪个档位规格」。 */
function stepToProviderConfig(
  step: BrainFallbackStep,
  configuredSpec: BrainTierSpec,
): LLMConfig | null {
  if (step === "configured") {
    return resolveProviderConfig(configuredSpec.provider, configuredSpec);
  }
  // 具体 provider 步：用「继承 configured 的 model/baseUrl/keyEnv 提示 + 该 provider」。
  const spec: BrainTierSpec = { ...configuredSpec, provider: step as BrainProvider };
  return resolveProviderConfig(step as BrainProvider, spec);
}

export interface BrainRouterCallParams<T> {
  messages: Message[];
  schema: ZodSchema<T>;
  options: LLMCallOptions;
  /** 可选：显式指定 npcId 用于 npcOverrides（默认取 options.characterId）。 */
  npcId?: string | null;
}

export interface BrainRouterCallResult<T> extends LLMCallResult<T> {
  routing: BrainRoutingDecision;
}

/**
 * BrainRouter：无状态路由 LLM 客户端。与 LLMClient.call 同签名（drop-in），
 * 额外返回 routing 决策（供预算/降级断言与观测）。
 */
export class BrainRouter {
  private config: BrainRoutingConfig;
  /** provider 家族 → 复用的 LLMClient 实例缓存（无状态：仅缓存「客户端」，不缓存会话）。 */
  private clientCache = new Map<string, LLMClient>();

  constructor(config?: BrainRoutingConfig) {
    this.config = config ?? deterministicDefaultConfig();
  }

  /** 热更：换配置并清空客户端缓存（下次 call 生效）。 */
  setConfig(config: BrainRoutingConfig): void {
    this.config = config;
    this.clientCache.clear();
  }

  getConfig(): BrainRoutingConfig {
    return this.config;
  }

  /** 从 worldDir 重新加载配置（热切换端点写回文件后调用）。 */
  reloadFromWorldDir(worldDir: string | null | undefined): void {
    this.setConfig(loadBrainRouting(worldDir));
  }

  /**
   * 无状态路由调用。永不抛（最终降级到 deterministic）。
   * getCostFn 可注入（默认读 llm_call_logs 的当日花费）——便于测试。
   */
  async call<T>(
    params: BrainRouterCallParams<T>,
    getCostFn: () => number = safeGetDailyCost,
  ): Promise<BrainRouterCallResult<T>> {
    const { schema, options } = params;
    const npcId = params.npcId ?? options.characterId ?? null;
    const { tierName, spec } = resolveTier(this.config, options.taskType, npcId);

    // 预算守卫：超上限 + degrade → 跳过 configured，从 fallbackChain 下一级起选。
    const spent = getCostFn();
    const overBudget =
      this.config.budget.onExceed === "degrade" &&
      spent >= this.config.budget.dailyYuanCap;

    const decision: BrainRoutingDecision = {
      provider: "deterministic",
      tier: tierName ?? null,
      degraded: false,
      reason: "",
    };

    const chain = this.buildEffectiveChain(overBudget);
    if (overBudget) {
      decision.degraded = true;
      decision.reason = `daily spend ${spent} >= cap ${this.config.budget.dailyYuanCap}; degraded past configured tier`;
    }

    let lastError: unknown = null;
    for (const step of chain) {
      const providerConfig = stepToProviderConfig(step, spec);
      if (!providerConfig) {
        // 该步不可用（缺 key 等）→ 记降级，继续下一步。
        decision.degraded = true;
        if (!decision.reason) {
          decision.reason = `step "${step}" unavailable (missing key/baseUrl); trying next`;
        }
        continue;
      }

      const client = this.getClient(providerConfig);
      try {
        // 无状态：每次都用「本次传入的 messages 的浅拷贝」，绝不复用上一次的数组/历史。
        const messages: Message[] = params.messages.map((m) => ({
          role: m.role,
          content: m.content,
        }));
        const result = await client.call({ messages, schema, options });
        decision.provider = providerConfig.provider as BrainProvider;
        return { ...result, routing: decision };
      } catch (err) {
        lastError = err;
        decision.degraded = true;
        decision.reason =
          decision.reason ||
          `provider "${providerConfig.provider}" failed: ${err instanceof Error ? err.message : String(err)}`;
        // 继续沿链降。
      }
    }

    // 理论不可达（deterministic 一定在链尾且一定可用）；防御性兜底。
    throw lastError ?? new Error("BrainRouter: no provider available (unexpected)");
  }

  /**
   * 只做「路由规划」而不实际调用 LLM：返回本次会尝试的第一个可用 provider 及降级决策。
   * 供预算/降级断言与观测（不触网、纯计算）。getCostFn 默认读当日花费。
   */
  planRouting(
    taskType: string,
    npcId?: string | null,
    getCostFn: () => number = safeGetDailyCost,
  ): { firstProvider: BrainProvider; decision: BrainRoutingDecision } {
    const { tierName, spec } = resolveTier(this.config, taskType, npcId);
    const spent = getCostFn();
    const overBudget =
      this.config.budget.onExceed === "degrade" &&
      spent >= this.config.budget.dailyYuanCap;

    const decision: BrainRoutingDecision = {
      provider: "deterministic",
      tier: tierName ?? null,
      degraded: false,
      reason: "",
    };
    if (overBudget) {
      decision.degraded = true;
      decision.reason = `daily spend ${spent} >= cap ${this.config.budget.dailyYuanCap}; degraded past configured tier`;
    }

    const chain = this.buildEffectiveChain(overBudget);
    for (const step of chain) {
      const providerConfig = stepToProviderConfig(step, spec);
      if (!providerConfig) {
        decision.degraded = true;
        if (!decision.reason) {
          decision.reason = `step "${step}" unavailable (missing key/baseUrl); trying next`;
        }
        continue;
      }
      decision.provider = providerConfig.provider as BrainProvider;
      return { firstProvider: providerConfig.provider as BrainProvider, decision };
    }
    return { firstProvider: "deterministic", decision };
  }

  /** 生成本次调用的有效 fallback 链。overBudget 时剔除首个 "configured"（跳过配置档位）。 */
  private buildEffectiveChain(overBudget: boolean): BrainFallbackStep[] {
    const chain = [...this.config.fallbackChain];
    if (overBudget) {
      const idx = chain.indexOf("configured");
      if (idx !== -1) chain.splice(idx, 1);
    }
    // 保证 deterministic 一定在链尾。
    if (!chain.includes("deterministic")) chain.push("deterministic");
    return chain;
  }

  private getClient(config: LLMConfig): LLMClient {
    const key = `${config.provider}::${config.baseURL}::${config.defaultModel}`;
    let client = this.clientCache.get(key);
    if (!client) {
      client = new LLMClient(config);
      this.clientCache.set(key, client);
    }
    return client;
  }
}

/** 安全读当日花费：DB 不可用（部分测试）时视为 0。 */
function safeGetDailyCost(): number {
  try {
    return getDailyCost();
  } catch {
    return 0;
  }
}
