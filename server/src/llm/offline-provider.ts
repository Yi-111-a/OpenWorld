// server/src/llm/offline-provider.ts
// WX-HARNESS-REQ-003 — 离线 provider 替身（SIMULATION 角色）。
//
// 当 WX_OFFLINE=1 或缺少 API key 时，LLMClient 不发任何网络请求，改由本模块返回
// 确定性、可复现的结构化输出。输出按 taskType 给出有意义的占位结果（足以让一次
// tick / 对话流程在离线下确定性地推进），对未覆盖的 taskType 退化为「按 zod schema
// 合成一个最小合法值」的通用兜底，保证 schema.safeParse 通过。
//
// 红线（WX-SEC-REQ-001）：本模块只产生「意图/候选」结构化数据，绝不直接写权威状态；
// 状态变化仍须经服务端动作 + 校验 + 持久化路径。

import type { ZodSchema } from "zod";
import type { Message } from "./prompt-builder.js";

/** 是否走离线替身：显式 WX_OFFLINE=1，或缺少 simulation key。 */
export function isOfflineLLM(config?: { apiKey?: string }): boolean {
  if (process.env.WX_OFFLINE === "1") return true;
  const key = config?.apiKey;
  return !key || key.trim().length === 0;
}

/**
 * 为给定 taskType 构造确定性离线输出。
 * 已知的 tick 相关 taskType 返回有意义的占位；其余用通用 zod 合成兜底。
 */
export function buildOfflineStructuredData(
  taskType: string,
  _messages: Message[],
  schema: ZodSchema<unknown>,
): unknown {
  switch (taskType) {
    case "reactive_decision":
      // 离线下角色一律「原地观察」，不主动行动 —— 让 tick 可确定性复现。
      return {
        actionType: "idle",
        targetId: "self",
        reason: "离线确定性占位：在原地安静观察，不主动行动。",
      };

    case "dialogue_turn":
      return {
        speaker: "",
        content: "……（离线占位台词）",
        shouldContinue: false,
        endReason: "离线占位：对话自然收束。",
        tags: ["offline"],
      };

    case "dialogue_finalize":
      return {
        memoriesGenerated: {},
        tags: ["offline"],
        endReason: "离线占位：对话收尾。",
      };

    case "micro_reflection":
      return {
        insight: "离线占位：今天过得平稳。",
        emotionShift: { valence: 0, arousal: 0 },
        tags: ["offline"],
      };

    case "reflection":
      return {
        insights: [
          {
            content: "离线占位：保持平常心，继续留意身边的人和事。",
            relatedMemoryIds: [],
            importance: 5,
            tags: ["offline"],
          },
        ],
        emotionShift: { valence: 0, arousal: 0 },
      };

    case "memory_eval":
      // 空评估：不改动任何已有记忆，保持确定性。
      return { evaluations: [] };

    default:
      // 未显式覆盖（如 summary / diary / sandbox_chat）：按 schema 合成最小合法值。
      return sampleFromZodSchema(schema);
  }
}

/**
 * 从 zod schema 确定性地合成一个最小合法值。仅支持本项目 output-schemas 用到的
 * 子集（object/string/number/boolean/array/record/enum/optional/nullable/default/effects）。
 */
export function sampleFromZodSchema(schema: unknown): unknown {
  const def = (schema as { _def?: Record<string, unknown> })?._def;
  if (!def) return null;
  const typeName = def.typeName as string;

  switch (typeName) {
    case "ZodObject": {
      const shapeDef = def.shape as (() => Record<string, unknown>) | Record<string, unknown>;
      const shape = typeof shapeDef === "function" ? shapeDef() : shapeDef;
      const out: Record<string, unknown> = {};
      for (const [key, sub] of Object.entries(shape)) {
        const value = sampleFromZodSchema(sub);
        if (value !== undefined) out[key] = value;
      }
      return out;
    }
    case "ZodString": {
      const min = numericCheck(def.checks, "min") ?? 0;
      let s = "占位";
      while (s.length < min) s += "x";
      return s;
    }
    case "ZodNumber": {
      const min = numericCheck(def.checks, "min");
      const max = numericCheck(def.checks, "max");
      if (min != null) return min;
      if (max != null) return Math.min(0, max);
      return 0;
    }
    case "ZodBoolean":
      return false;
    case "ZodArray": {
      const min = (def.minLength as { value?: number } | undefined)?.value ?? 0;
      const arr: unknown[] = [];
      for (let i = 0; i < min; i++) arr.push(sampleFromZodSchema(def.type));
      return arr;
    }
    case "ZodRecord":
      return {};
    case "ZodEnum":
      return (def.values as unknown[])[0];
    case "ZodNativeEnum": {
      const values = Object.values(def.values as Record<string, unknown>);
      return values[0];
    }
    case "ZodOptional":
      return undefined; // 省略可选字段
    case "ZodNullable":
      return null;
    case "ZodDefault":
      return (def.defaultValue as () => unknown)();
    case "ZodEffects":
      return sampleFromZodSchema(def.schema);
    case "ZodLiteral":
      return def.value;
    default:
      return null;
  }
}

function numericCheck(
  checks: unknown,
  kind: "min" | "max",
): number | undefined {
  if (!Array.isArray(checks)) return undefined;
  const found = checks.find((c) => (c as { kind?: string }).kind === kind);
  return found ? (found as { value: number }).value : undefined;
}
