// server/src/llm/brain-routing.ts
// WX-BRAIN-REQ-009 — 加载 <worldDir>/config/brain-routing.json（docs/living-town-plan.md §2.1）。
//
// 归一化为 BrainRoutingConfig，并暴露 resolveTier（按 taskType/npcId 解析档位名）。
// 缺文件 / 解析失败 / schema 非法 → 全 deterministic 默认（CI 默认，逐字节稳定，不抛）。
//
// provider 家族切换（deepseek / openai 兼容 / ollama /v1 / deterministic）的思路
// ported from ai-town convex/util/llm.ts (MIT) —— 其 getLLMConfig 按 env 在多 provider 间切换。
// 我们把「切换」从 env 移到 worldDir 配置文件 + 档位/任务/角色路由，key 仍只经环境变量引用。
//
// 红线：配置文件里绝不含明文 apiKey；若出现则加载时剥离并 warn（WX-BRAIN-AC-009）。

import fs from "node:fs";
import path from "node:path";
import type {
  BrainRoutingConfig,
  BrainTierSpec,
  BrainProvider,
  BrainBudget,
  BrainFallbackStep,
} from "../types/brain-routing.js";

const VALID_PROVIDERS: readonly BrainProvider[] = [
  "deepseek",
  "openai-compatible",
  "ollama",
  "deterministic",
];

const VALID_FALLBACK_STEPS: readonly BrainFallbackStep[] = [
  "configured",
  "ollama",
  "deterministic",
  "deepseek",
  "openai-compatible",
];

const DEFAULT_BUDGET: BrainBudget = { dailyYuanCap: 5, onExceed: "degrade" };
const DEFAULT_FALLBACK_CHAIN: BrainFallbackStep[] = [
  "configured",
  "ollama",
  "deterministic",
];

/** 无配置时的默认：任何 taskType/npc 都解析到一个 deterministic 档位。 */
export function deterministicDefaultConfig(): BrainRoutingConfig {
  return {
    tiers: { deterministic: { provider: "deterministic" } },
    taskOverrides: {},
    npcOverrides: {},
    budget: { ...DEFAULT_BUDGET },
    fallbackChain: [...DEFAULT_FALLBACK_CHAIN],
    fromFile: false,
  };
}

/** brain-routing.json 的候选路径（worldDir/config 优先，向后兼容 worldDir 根）。 */
export function brainRoutingConfigPath(worldDir: string): string {
  return path.join(worldDir, "config", "brain-routing.json");
}

function candidatePaths(worldDir: string): string[] {
  return [
    path.join(worldDir, "config", "brain-routing.json"),
    path.join(worldDir, "brain-routing.json"),
  ];
}

/**
 * 加载并归一化路由配置。缺文件 / 非法 → deterministicDefaultConfig()（不抛）。
 */
export function loadBrainRouting(worldDir: string | null | undefined): BrainRoutingConfig {
  if (!worldDir) return deterministicDefaultConfig();

  for (const filePath of candidatePaths(worldDir)) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const raw = fs.readFileSync(filePath, "utf-8");
      const parsed = JSON.parse(raw) as unknown;
      return normalizeRoutingConfig(parsed);
    } catch (err) {
      // 解析失败：记 warning，回落 deterministic（不抛）。
      // eslint-disable-next-line no-console
      console.warn(
        `[brain-routing] failed to parse ${filePath}, falling back to deterministic:`,
        err instanceof Error ? err.message : String(err),
      );
      return deterministicDefaultConfig();
    }
  }
  return deterministicDefaultConfig();
}

/** 归一化任意 JSON 为合法 BrainRoutingConfig（剥离明文 key，缺省量化默认）。 */
export function normalizeRoutingConfig(raw: unknown): BrainRoutingConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return deterministicDefaultConfig();
  }
  const r = raw as Record<string, unknown>;

  const tiers = normalizeTiers(r.tiers);
  // 无任何合法档位 → 视为全 deterministic 默认（避免解析出「空档位表」这种半残状态）。
  if (Object.keys(tiers).length === 0) {
    return deterministicDefaultConfig();
  }

  return {
    tiers,
    taskOverrides: normalizeStringMap(r.taskOverrides),
    npcOverrides: normalizeNpcOverrides(r.npcOverrides),
    budget: normalizeBudget(r.budget),
    fallbackChain: normalizeFallbackChain(r.fallbackChain),
    fromFile: true,
  };
}

function normalizeTiers(raw: unknown): Record<string, BrainTierSpec> {
  const out: Record<string, BrainTierSpec> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [name, spec] of Object.entries(raw as Record<string, unknown>)) {
    if (!spec || typeof spec !== "object" || Array.isArray(spec)) continue;
    const s = spec as Record<string, unknown>;
    const provider = normalizeProvider(s.provider);
    if (!provider) continue;

    const tier: BrainTierSpec = { provider };
    if (typeof s.model === "string" && s.model.trim()) tier.model = s.model.trim();
    if (typeof s.baseUrl === "string" && s.baseUrl.trim()) tier.baseUrl = s.baseUrl.trim();
    if (typeof s.keyEnv === "string" && s.keyEnv.trim()) tier.keyEnv = s.keyEnv.trim();

    // 红线：剥离配置文件里的任何明文 key（apiKey / key / apiKeyValue 等）。
    if ("apiKey" in s || "key" in s) {
      // eslint-disable-next-line no-console
      console.warn(
        `[brain-routing] tier "${name}" contained an inline plaintext key; stripped (use keyEnv instead).`,
      );
    }
    out[name] = tier;
  }
  return out;
}

function normalizeProvider(raw: unknown): BrainProvider | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  // 常见别名归一。
  if (v === "openai" || v === "openai_compatible" || v === "openai-compatible") {
    return "openai-compatible";
  }
  return (VALID_PROVIDERS as readonly string[]).includes(v)
    ? (v as BrainProvider)
    : null;
}

function normalizeStringMap(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "string" && v.trim()) out[k] = v.trim();
  }
  return out;
}

function normalizeNpcOverrides(raw: unknown): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [npcId, taskMap] of Object.entries(raw as Record<string, unknown>)) {
    const normalized = normalizeStringMap(taskMap);
    if (Object.keys(normalized).length > 0) out[npcId] = normalized;
  }
  return out;
}

function normalizeBudget(raw: unknown): BrainBudget {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_BUDGET };
  }
  const r = raw as Record<string, unknown>;
  const cap =
    typeof r.dailyYuanCap === "number" && Number.isFinite(r.dailyYuanCap) && r.dailyYuanCap >= 0
      ? r.dailyYuanCap
      : DEFAULT_BUDGET.dailyYuanCap;
  const onExceed = r.onExceed === "block" ? "block" : "degrade";
  return { dailyYuanCap: cap, onExceed };
}

function normalizeFallbackChain(raw: unknown): BrainFallbackStep[] {
  if (!Array.isArray(raw)) return [...DEFAULT_FALLBACK_CHAIN];
  const out: BrainFallbackStep[] = [];
  for (const step of raw) {
    if (
      typeof step === "string" &&
      (VALID_FALLBACK_STEPS as readonly string[]).includes(step) &&
      !out.includes(step as BrainFallbackStep)
    ) {
      out.push(step as BrainFallbackStep);
    }
  }
  // 保证 deterministic 一定在链尾兜底（否则可能选不出 provider）。
  if (!out.includes("deterministic")) out.push("deterministic");
  if (out.length === 1) {
    // 只有 deterministic → 补一个 configured 在前，尊重「先试配置档位」的语义。
    return ["configured", ...out];
  }
  return out;
}

/**
 * 按 (taskType, npcId) 解析档位名（优先级：npcOverrides > taskOverrides > 首个 tier）。
 * 返回 tier 名（一定存在于 config.tiers 中；无匹配时回落到第一个已知 tier）。
 */
export function resolveTier(
  config: BrainRoutingConfig,
  taskType: string,
  npcId?: string | null,
): { tierName: string; spec: BrainTierSpec } {
  const tierNames = Object.keys(config.tiers);
  // npc 级覆盖优先。
  if (npcId && config.npcOverrides[npcId]?.[taskType]) {
    const name = config.npcOverrides[npcId][taskType];
    if (config.tiers[name]) return { tierName: name, spec: config.tiers[name] };
  }
  // 任务级覆盖。
  if (config.taskOverrides[taskType]) {
    const name = config.taskOverrides[taskType];
    if (config.tiers[name]) return { tierName: name, spec: config.tiers[name] };
  }
  // 回落：首个已知 tier（deterministic 默认下即 "deterministic"）。
  const first = tierNames[0];
  return { tierName: first, spec: config.tiers[first] };
}
