// generators/map/src/map-review.mjs
// WX-GEN-REQ-003 — 用 Gemini 看图评审一张出图，返回 { pass, issues, promptAdjustments }。
// 判据：正上方俯视 / 无文字 / 路面不被遮挡 / 贴合场景 / 可进入建筑横切露室内 / 边界清晰。
// 红线：失败 / 无 key / 不可解析 → **视为通过、降级、不抛、不泄漏 key / 原始响应**。

// 审查提示词（中文，要求返回严格 JSON；不含 key，不回显原始响应）。
export const MAP_REVIEW_INSTRUCTION =
  "你是 2D 俯视游戏地图的质检员。只输出一个 JSON 对象：" +
  '{"pass": true|false, "issues": ["..."], "promptAdjustments": "..."}。' +
  "判定这张地图是否满足：①严格正上方俯视（无透视 / 无侧视）；②画面内没有任何文字 / 招牌字 / 水印；" +
  "③主要路面清晰、不被建筑或装饰遮挡；④画风统一、贴合场景；⑤可进入建筑为横切露出室内、入口为墙体缺口；⑥地图边界清晰。" +
  "全部满足则 pass=true、issues=[]、promptAdjustments=\"\"；否则 pass=false，issues 列出问题，" +
  "promptAdjustments 写一句可直接追加到出图提示词、用于纠正这些问题的中文补充约束。";

/**
 * 把（可能不规范的）审查响应解析为安全的裁决对象。纯函数，永不抛。
 * 解析失败 → 降级为通过。
 * @param {any} raw  已解析的对象，或可含 JSON 的字符串
 * @returns {{ pass:boolean, issues:string[], promptAdjustments:string, degraded:boolean }}
 */
export function parseReviewVerdict(raw) {
  let obj = raw;
  if (typeof raw === "string") {
    try {
      const m = raw.match(/\{[\s\S]*\}/);
      obj = m ? JSON.parse(m[0]) : JSON.parse(raw);
    } catch {
      return { pass: true, issues: [], promptAdjustments: "", degraded: true };
    }
  }
  if (!obj || typeof obj !== "object") {
    return { pass: true, issues: [], promptAdjustments: "", degraded: true };
  }
  const pass = obj.pass === true || obj.pass === "true";
  const issues = Array.isArray(obj.issues)
    ? obj.issues.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim())
    : [];
  const promptAdjustments = typeof obj.promptAdjustments === "string" ? obj.promptAdjustments.trim() : "";
  return { pass, issues, promptAdjustments, degraded: false };
}

// 是否有视觉审查 key（无 → 不发网络请求、降级通过）。
function hasVisionKey() {
  return process.env.WX_OFFLINE !== "1" && !!(process.env.VISION_API_KEY || "");
}

function hasInteractionsKey() {
  return process.env.WX_OFFLINE !== "1" && !!(process.env.GEMINI_INTERACTIONS_API_KEY || "");
}

// 选一个可用的视觉审查后端（注入优先 > Gemini Interactions > OpenRouter VISION > 无）。
async function resolveVisionJSON(deps) {
  if (deps.visionJSON) return deps.visionJSON;
  if (hasInteractionsKey()) return (await import("./models/gemini-interactions.mjs")).interactionsVisionJSON;
  if (hasVisionKey()) return (await import("./models/gemini-pro.mjs")).geminiProVisionJSON;
  return null;
}

/**
 * 评审一张出图。可注入 `visionJSON(text, buffers)` 替身（默认动态 import geminiProVisionJSON）。
 * 无 key / 失败 / 不可解析 → 降级为通过（degraded:true），不抛、不泄漏。
 * @param {Buffer} imageBuffer
 * @param {{ extraCriteria?: string }} [context]
 * @param {{ visionJSON?: Function }} [deps]
 * @returns {Promise<{ pass:boolean, issues:string[], promptAdjustments:string, degraded:boolean }>}
 */
export async function reviewMapImage(imageBuffer, context = {}, deps = {}) {
  const visionJSON = await resolveVisionJSON(deps);
  if (!visionJSON) {
    return { pass: true, issues: [], promptAdjustments: "", degraded: true };
  }
  try {
    const instruction = context.extraCriteria
      ? `${MAP_REVIEW_INSTRUCTION}\n额外判据：${context.extraCriteria}`
      : MAP_REVIEW_INSTRUCTION;
    const raw = await visionJSON(instruction, [imageBuffer], { logStep: "map-review" });
    return parseReviewVerdict(raw);
  } catch {
    // 降级为通过；不回显错误细节 / key。
    return { pass: true, issues: [], promptAdjustments: "", degraded: true };
  }
}
