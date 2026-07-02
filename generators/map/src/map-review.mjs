// generators/map/src/map-review.mjs
// WX-GEN-REQ-003 — 用 Gemini 看图评审一张出图，返回 { pass, issues, promptAdjustments }。
// 判据：正上方俯视 / 无文字 / 路面不被遮挡 / 贴合场景 / 可进入建筑横切露室内 / 边界清晰。
// 红线：失败 / 无 key / 不可解析 → **视为通过、降级、不抛、不泄漏 key / 原始响应**。

// WX-GEN-REQ-016：两段审查 instruction 外部化到 prompts/prompts.json
// （key `map-review.map-review-instruction` / `map-review.grid-tile-scale-instruction`）。
// 模块加载时同步读该 JSON；读取/解析失败 → 回退到下方保留的内置常量 fallback（不抛、不降级）。
import { loadPromptBlocks, getBlock } from "../prompts/load-prompts.mjs";

// 内置常量（fallback）：与 prompts.json 中对应块逐字符一致。prompts.json 缺失/损坏时用它。
const MAP_REVIEW_INSTRUCTION_FALLBACK =
  "你是 2D 俯视游戏地图的质检员。只输出一个 JSON 对象：" +
  '{"pass": true|false, "issues": ["..."], "promptAdjustments": "..."}。' +
  "判定这张地图是否满足：①严格正上方俯视（无透视 / 无侧视）；②画面内没有任何文字 / 招牌字 / 水印；" +
  "③主要路面清晰、不被建筑或装饰遮挡；④画风统一、贴合场景；⑤可进入建筑为横切露出室内、入口为墙体缺口；⑥地图边界清晰。" +
  "全部满足则 pass=true、issues=[]、promptAdjustments=\"\"；否则 pass=false，issues 列出问题，" +
  "promptAdjustments 写一句可直接追加到出图提示词、用于纠正这些问题的中文补充约束。";

// 模块加载时同步读 prompts.json（失败 → null，getBlock 自动回退到 fallback）。
const PROMPT_BLOCKS = loadPromptBlocks();

// 审查提示词（中文，要求返回严格 JSON；不含 key，不回显原始响应）。
export const MAP_REVIEW_INSTRUCTION = getBlock(PROMPT_BLOCKS, "map-review.map-review-instruction", MAP_REVIEW_INSTRUCTION_FALLBACK);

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

// —— 角色尺度审查（WX-GEN-REQ-011 图像软门；真实视觉、env 门控、可降级、不泄漏 key）——
// 内置常量（fallback）：与 prompts.json 中 `map-review.grid-tile-scale-instruction` 逐字符一致。
const GRID_TILE_SCALE_INSTRUCTION_FALLBACK =
  "你是 2D 俯视像素游戏地图的【尺度质检员】。判断这张单格地图中物体相对【一个玩家角色】的大小是否合理。只输出一个 JSON：" +
  '{"pass":true|false,"scores":{"characterToDoorRatio":0,"characterToFurnitureRatio":0,"characterToRoomRatio":0,"enterability":0,"activitySpace":0,"functionLegibility":0},"issues":[{"type":"...","message":"..."}],"promptAdjustments":"..."}。' +
  "评分 1=理想、0=严重失调：characterToDoorRatio=门宽约一个角色宽(可走入)；characterToFurnitureRatio=床/桌/柜台/炉/砧/货架约为角色1~2倍占地、未占满房间；" +
  "characterToRoomRatio=房间相对角色紧凑可住、非空旷巨盒；enterability=入口为清晰墙体缺口可进入；activitySpace=房间地面留有明显活动空地；functionLegibility=家具/功能可辨认。" +
  "问题 type 取：GIANT_BOX、OVERSIZED_FURNITURE、CHARACTER_TOO_SMALL、UNCLEAR_DOOR、NO_ACTIVITY_SPACE。" +
  "当 characterToDoorRatio/characterToFurnitureRatio/characterToRoomRatio 任一<0.5，或 enterability/activitySpace<0.5 时 pass=false；否则 pass=true、issues=[]。" +
  "promptAdjustments 写一句可直接追加到出图提示词、用于纠正尺度问题的中文补充约束。";

export const GRID_TILE_SCALE_INSTRUCTION = getBlock(PROMPT_BLOCKS, "map-review.grid-tile-scale-instruction", GRID_TILE_SCALE_INSTRUCTION_FALLBACK);

const SCALE_ISSUE_TYPES = new Set(["GIANT_BOX", "OVERSIZED_FURNITURE", "CHARACTER_TOO_SMALL", "UNCLEAR_DOOR", "NO_ACTIVITY_SPACE"]);

/** 解析尺度裁决。纯函数、永不抛；解析失败 → 降级通过。缺分按 1（不误判失败）。 */
export function parseScaleVerdict(raw) {
  let obj = raw;
  if (typeof raw === "string") { try { const m = raw.match(/\{[\s\S]*\}/); obj = m ? JSON.parse(m[0]) : JSON.parse(raw); } catch { return { pass: true, scores: {}, issues: [], promptAdjustments: "", degraded: true }; } }
  if (!obj || typeof obj !== "object") return { pass: true, scores: {}, issues: [], promptAdjustments: "", degraded: true };
  const clamp01 = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1; };
  const s = obj.scores && typeof obj.scores === "object" ? obj.scores : {};
  const scores = {}; for (const k of ["characterToDoorRatio", "characterToFurnitureRatio", "characterToRoomRatio", "enterability", "activitySpace", "functionLegibility"]) scores[k] = clamp01(s[k]);
  const issues = Array.isArray(obj.issues) ? obj.issues.map((it) => typeof it === "string" ? { type: "GENERIC", message: it } : (it && typeof it === "object" ? { type: SCALE_ISSUE_TYPES.has(it.type) ? it.type : "GENERIC", message: String(it.message || "") } : null)).filter(Boolean) : [];
  const promptAdjustments = typeof obj.promptAdjustments === "string" ? obj.promptAdjustments.trim() : "";
  return { pass: obj.pass === true || obj.pass === "true", scores, issues, promptAdjustments, degraded: false };
}

/**
 * 评审单格出图的【角色尺度】。无 key / 失败 / 不可解析 → 降级为通过（degraded:true），不抛、不泄漏。
 * @param {Buffer} imageBuffer
 * @param {{ area?:string, summary?:string, extraCriteria?:string }} [ctx]
 * @param {{ visionJSON?:Function }} [deps]
 */
export async function reviewGridTileScale(imageBuffer, ctx = {}, deps = {}) {
  if (process.env.GRID_TILE_SCALE_REVIEW === "0") return { pass: true, scores: {}, issues: [], promptAdjustments: "", degraded: true };
  const visionJSON = await resolveVisionJSON(deps);
  if (!visionJSON) return { pass: true, scores: {}, issues: [], promptAdjustments: "", degraded: true };
  try {
    const ctxLine = (ctx.area || ctx.summary) ? `\n本格语境：「${ctx.area || ""}」——${ctx.summary || ""}` : "";
    const instruction = GRID_TILE_SCALE_INSTRUCTION + ctxLine + (ctx.extraCriteria ? `\n额外判据：${ctx.extraCriteria}` : "");
    const raw = await visionJSON(instruction, [imageBuffer], { logStep: "grid-tile-scale-review" });
    return parseScaleVerdict(raw);
  } catch {
    return { pass: true, scores: {}, issues: [], promptAdjustments: "", degraded: true };
  }
}
