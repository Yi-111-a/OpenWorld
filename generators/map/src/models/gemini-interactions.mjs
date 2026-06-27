// generators/map/src/models/gemini-interactions.mjs
// Gemini Interactions API（图像理解/审查）客户端。仅用于**视觉审查**（该 key 无图生成配额）。
// env 门控：需 GEMINI_INTERACTIONS_API_KEY；缺失/失败 → 调用方降级为通过。不泄漏 key/原始响应、不进 CI。
//
// 端点：POST {BASE}/interactions，鉴权头 x-goog-api-key。请求/响应 schema 以最稳妥猜测实现，
// 响应解析为「递归找首个文本字段 → 提取其中 JSON」，对 schema 变体有一定鲁棒性；任何不符即抛（调用方降级）。

const DEFAULT_BASE = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_MODEL = "gemini-3.5-flash";

export function interactionsReviewAvailable() {
  return process.env.WX_OFFLINE !== "1" && !!(process.env.GEMINI_INTERACTIONS_API_KEY || "");
}

// 递归在响应对象里找第一个非空字符串（容忍 schema 变体：output/candidates/content/parts/text…）。
function findFirstText(obj, depth = 0) {
  if (depth > 8 || obj == null) return "";
  if (typeof obj === "string") return obj.trim();
  if (Array.isArray(obj)) {
    for (const it of obj) {
      const t = findFirstText(it, depth + 1);
      if (t) return t;
    }
    return "";
  }
  if (typeof obj === "object") {
    // 优先常见文本字段。
    for (const k of ["text", "outputText", "content", "output", "candidates", "parts", "message"]) {
      if (k in obj) {
        const t = findFirstText(obj[k], depth + 1);
        if (t) return t;
      }
    }
    for (const v of Object.values(obj)) {
      const t = findFirstText(v, depth + 1);
      if (t) return t;
    }
  }
  return "";
}

/**
 * 发一次图像审查请求。可注入 fetchImpl 替身用于测试。
 * @param {string} instruction
 * @param {Buffer} imageBuffer
 * @param {{ fetchImpl?: Function, requestTimeoutMs?: number }} [deps]
 * @returns {Promise<string>}  模型返回的文本（供 parseReviewVerdict 解析）
 */
export async function interactionsReview(instruction, imageBuffer, deps = {}) {
  const apiKey = process.env.GEMINI_INTERACTIONS_API_KEY || "";
  if (!apiKey) throw new Error("Gemini Interactions: 未配置 API key");
  const base = (process.env.GEMINI_INTERACTIONS_BASE_URL || DEFAULT_BASE).replace(/\/+$/, "");
  const model = process.env.GEMINI_INTERACTIONS_MODEL || DEFAULT_MODEL;
  const fetchImpl = deps.fetchImpl || fetch;
  const timeoutMs = deps.requestTimeoutMs || 60000;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${base}/interactions`, {
      method: "POST",
      headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        input: [
          { type: "text", text: instruction },
          { type: "image", mime_type: "image/png", data: Buffer.from(imageBuffer).toString("base64") },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      // 不回显响应体（可能含敏感信息）；只报状态。
      throw new Error(`Gemini Interactions API ${res.status}`);
    }
    const data = await res.json();
    const text = findFirstText(data);
    if (!text) throw new Error("Gemini Interactions: 响应无文本");
    return text;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 适配 reviewMapImage 的 deps.visionJSON 形态：(text, buffers, opts) → 解析后的 JSON 对象。
 * 解析失败抛出（调用方降级为通过）。
 */
export async function interactionsVisionJSON(text, imageBuffers, opts = {}) {
  const raw = await interactionsReview(text, imageBuffers[0], opts);
  const m = raw.match(/\{[\s\S]*\}/);
  return m ? JSON.parse(m[0]) : JSON.parse(raw);
}
