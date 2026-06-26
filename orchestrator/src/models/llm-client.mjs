/**
 * Orchestrator LLM client — OpenAI-compatible chat completions.
 * Reads ORCHESTRATOR_* env vars. Loads env from WorldX root.
 */

import dotenv from "dotenv";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import {
  STRUCTURED_OUTPUT_MODES,
  resolveStructuredOutputMode,
  getStructuredOutputAttemptModes,
  isUnsupportedJsonModeError,
  parsePossiblyMalformedJSON,
} from "../../../shared/structured-output.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, "../../../.env") });

const DEFAULT_BASE_URL = "https://openrouter.ai/api/v1";
const DEFAULT_MODEL = "google/gemini-2.5-pro-preview";
const DEFAULT_JSON_RETRIES = parseInt(process.env.ORCHESTRATOR_JSON_RETRIES || "3", 10);
const DEFAULT_REQUEST_TIMEOUT_MS = parseInt(process.env.ORCHESTRATOR_TIMEOUT_MS || "120000", 10);
const DEFAULT_STRUCTURED_OUTPUT_MODE = resolveStructuredOutputMode(
  undefined,
  process.env.ORCHESTRATOR_STRUCTURED_OUTPUT_MODE,
  STRUCTURED_OUTPUT_MODES.PROMPT_ONLY,
);
const structuredOutputCapabilityCache = new Map();

function logModelCall(step, model, promptSummary) {
  console.log(`[${step}] ${model} request:\n${promptSummary.slice(0, 2000)}${promptSummary.length > 2000 ? "…" : ""}`);
}

function logModelResponse(step, model, text) {
  console.log(`[${step}] ${model} response (${text.length} chars)`);
}

function logError(step, error) {
  console.error(`[${step}]`, error);
}

// WX-HARNESS-REQ-003 — 离线替身（ORCHESTRATOR 角色，世界设计）。
// 缺 ORCHESTRATOR_API_KEY 或 WX_OFFLINE=1 时启用。
function isOfflineOrchestrator() {
  return process.env.WX_OFFLINE === "1" || !(process.env.ORCHESTRATOR_API_KEY || "");
}

// 纯函数 FNV-1a 哈希（不依赖挂钟/随机），保证同输入 → 同输出。
function fnv1aHex(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// 离线下返回确定性 JSON 文本（由消息内容哈希派生），供 chatJSON 解析。
// 注意：这是离线降级占位，不驱动完整世界设计管线；真实世界设计需配置 key。
export function buildOfflineOrchestratorText(messages) {
  const joined = messages.map((m) => `[${m.role}]${m.content}`).join("\n");
  const hash = fnv1aHex(joined);
  return JSON.stringify({
    offline: true,
    echoHash: hash,
    summaries: [`离线确定性占位（hash=${hash}）`],
    notes: "WX_OFFLINE deterministic stub; configure ORCHESTRATOR_API_KEY for real generation.",
  });
}

export async function chat(messages, { temperature = 0.3, logStep = "orchestrator", requestTimeoutMs, responseFormatType, maxTokens } = {}) {
  const BASE_URL = process.env.ORCHESTRATOR_BASE_URL || DEFAULT_BASE_URL;
  const API_KEY = process.env.ORCHESTRATOR_API_KEY || "";
  const MODEL = process.env.ORCHESTRATOR_MODEL || DEFAULT_MODEL;
  const timeoutMs =
    Number.isFinite(requestTimeoutMs) && requestTimeoutMs > 0
      ? requestTimeoutMs
      : DEFAULT_REQUEST_TIMEOUT_MS;

  const promptSummary = messages.map((m) => `[${m.role}] ${m.content.slice(0, 500)}`).join("\n");
  logModelCall(logStep, MODEL, promptSummary);

  // 离线替身：不发任何网络请求，返回确定性 JSON 文本。
  if (isOfflineOrchestrator()) {
    const text = buildOfflineOrchestratorText(messages);
    logModelResponse(logStep, `${MODEL} (offline)`, text);
    return text;
  }

  async function sendRequest() {
    const body = {
      model: MODEL,
      messages,
      temperature,
    };
    if (maxTokens != null) {
      body.max_tokens = maxTokens;
    }
    if (responseFormatType) {
      body.response_format = { type: responseFormatType };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${BASE_URL}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        const err = await res.text();
        const error = new Error(`Orchestrator API error ${res.status}: ${err}`);
        logError(logStep, error);
        throw error;
      }

      const data = await res.json();
      const text = data.choices?.[0]?.message?.content ?? "";
      logModelResponse(logStep, MODEL, text);
      return text;
    } catch (e) {
      if (e.name === "AbortError") {
        const error = new Error(`Orchestrator request timed out after ${timeoutMs / 1000}s`);
        logError(logStep, error);
        throw error;
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  return sendRequest();
}

/**
 * JSON-mode chat. Supports either:
 * - chatJSON(messages, opts) — same as map generator
 * - chatJSON({ systemMessage, userMessage, temperature, logStep }) — orchestrator convenience
 */
export async function chatJSON(arg, maybeOpts = {}) {
  let messages;
  let opts = { ...maybeOpts };

  if (Array.isArray(arg)) {
    messages = arg;
  } else {
    const { systemMessage, userMessage, temperature = 0.3, structuredOutputMode, logStep = "orchestrator" } = arg;
    if (systemMessage == null || userMessage == null) {
      throw new Error("chatJSON: when using object form, systemMessage and userMessage are required");
    }
    messages = [
      { role: "system", content: systemMessage },
      { role: "user", content: userMessage },
    ];
    opts = { ...opts, temperature, structuredOutputMode, logStep };
  }

  let lastError = null;
  const retries = opts.jsonRetries ?? DEFAULT_JSON_RETRIES;
  const structuredOutputMode = resolveStructuredOutputMode(
    opts.structuredOutputMode,
    process.env.ORCHESTRATOR_STRUCTURED_OUTPUT_MODE,
    DEFAULT_STRUCTURED_OUTPUT_MODE,
  );
  const baseURL = process.env.ORCHESTRATOR_BASE_URL || DEFAULT_BASE_URL;
  const model = process.env.ORCHESTRATOR_MODEL || DEFAULT_MODEL;
  const capabilityKey = `${baseURL}::${model}`;

  for (let attempt = 1; attempt <= retries; attempt++) {
    const attemptModes = getStructuredOutputAttemptModes(
      structuredOutputMode,
      structuredOutputCapabilityCache.get(capabilityKey),
    );

    for (const mode of attemptModes) {
      try {
        const raw = await chat(messages, {
          ...opts,
          maxTokens: opts.maxTokens,
          responseFormatType:
            mode === STRUCTURED_OUTPUT_MODES.JSON_OBJECT ? "json_object" : undefined,
        });
        return parsePossiblyMalformedJSON(raw);
      } catch (error) {
        lastError = error;

        if (
          mode === STRUCTURED_OUTPUT_MODES.JSON_OBJECT &&
          isUnsupportedJsonModeError(error)
        ) {
          structuredOutputCapabilityCache.set(
            capabilityKey,
            STRUCTURED_OUTPUT_MODES.PROMPT_ONLY,
          );
          if (structuredOutputMode === STRUCTURED_OUTPUT_MODES.AUTO) {
            console.warn(
              `[${opts.logStep || "orchestrator"}] json_object unsupported, falling back to prompt-only JSON.`,
            );
            continue;
          }
        }

        if (
          structuredOutputMode === STRUCTURED_OUTPUT_MODES.AUTO &&
          mode === STRUCTURED_OUTPUT_MODES.JSON_OBJECT &&
          attemptModes.includes(STRUCTURED_OUTPUT_MODES.PROMPT_ONLY)
        ) {
          console.warn(
            `[${opts.logStep || "orchestrator"}] structured JSON request failed, retrying with prompt-only JSON.`,
          );
          continue;
        }

        if (attempt < retries) {
          console.warn(
            `[${opts.logStep || "orchestrator"}] JSON parse/request failed on attempt ${attempt}/${retries} (${mode}), retrying...`,
          );
        }
        break;
      }
    }
  }

  throw lastError || new Error("Failed to parse Orchestrator JSON response");
}
