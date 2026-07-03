// server/src/types/brain-routing.ts
// WX-BRAIN-REQ-009/010/011 — 活小镇模型路由表类型（docs/living-town-plan.md §2）。
//
// 红线：key 只经 keyEnv 引用环境变量；配置文件里绝不含明文 apiKey。

/** 支持的 provider 家族。deterministic = 离线确定性替身（无配置时的默认）。 */
export type BrainProvider =
  | "deepseek"
  | "openai-compatible"
  | "ollama"
  | "deterministic";

/** 单个档位（tier）的 provider 规格。apiKey 永不出现在此——只用 keyEnv 引用环境变量。 */
export interface BrainTierSpec {
  provider: BrainProvider;
  /** 模型名（deterministic 可省略）。 */
  model?: string;
  /** OpenAI 兼容基址（应含 /v1；ollama 本地默认 http://localhost:11434/v1）。 */
  baseUrl?: string;
  /** 读 process.env[keyEnv] 取 key；缺失/空 → 该 tier 视为无 key，走 fallbackChain。 */
  keyEnv?: string;
}

/** onExceed 语义：超预算后的处置。degrade = 降到 fallbackChain 下一级。 */
export type BrainBudgetOnExceed = "degrade" | "block";

export interface BrainBudget {
  /** 单日累计花费上限（读 llm_call_logs 估算）。 */
  dailyYuanCap: number;
  onExceed: BrainBudgetOnExceed;
}

/** fallbackChain 元素：configured=当前解析出的档位 provider；其余为具体 provider 家族。 */
export type BrainFallbackStep =
  | "configured"
  | "ollama"
  | "deterministic"
  | "deepseek"
  | "openai-compatible";

export interface BrainRoutingConfig {
  /** 已知档位（至少含逻辑档位名，如 chat/deliberate）。 */
  tiers: Record<string, BrainTierSpec>;
  /** 按任务类型改档：taskType → tier 名。 */
  taskOverrides: Record<string, string>;
  /** 按 NPC 改档：npcId → { taskType → tier 名 }。 */
  npcOverrides: Record<string, Record<string, string>>;
  budget: BrainBudget;
  fallbackChain: BrainFallbackStep[];
  /** 是否来自真实配置文件（false = 缺文件/非法 → 全 deterministic 默认）。 */
  fromFile: boolean;
}

/** 一次路由决策的可观测结果（供预算/降级断言与日志）。 */
export interface BrainRoutingDecision {
  /** 最终选定的 provider。 */
  provider: BrainProvider;
  /** 解析出的 tier 名（无匹配时为 null）。 */
  tier: string | null;
  /** 是否发生了降级（超预算 / provider 不可用）。 */
  degraded: boolean;
  /** 降级/选择原因（人类可读）。 */
  reason: string;
}
