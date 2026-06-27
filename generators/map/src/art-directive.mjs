// generators/map/src/art-directive.mjs
// WX-GEN-REQ-001 — 设计层：把"世界设定 + 某张图的功能/风貌"浓缩成一条 art 指令
// （仅画风 + 构图 + 配色/氛围，**无人物 / 无剧情 / 无文字**），作为 step1-map-generation.md 的 {{userPrompt}}。
//
// 在线：DeepSeek（ORCHESTRATOR_*，design-art-directive 提示词）产 { directive }。
// 离线 / 无 key / 调用失败：回退**确定性模板指令**（同输入逐字符一致，无挂钟 / 随机）。
// 输出统一经 sanitizeDirective 清洗，剔除人物 / 文字类违禁词（守 LLM 只产美术皮肤的红线）。

// 违禁词：art 指令不得含人物 / 剧情 / 文字类内容（碰撞 / 角色由权威状态决定，出图不画人不写字）。
export const FORBIDDEN_TOKENS = [
  "人物",
  "角色",
  "人群",
  "行人",
  "character",
  "characters",
  "people",
  "person",
  "文字",
  "字样",
  "招牌字",
  "text",
  "label",
  "caption",
  "watermark",
  "水印",
  "剧情",
  "story",
];

/**
 * 清洗 art 指令：移除任何违禁词出现（大小写不敏感），并规整空白 / 标点。
 * 保证返回串不含 FORBIDDEN_TOKENS 中任何词。纯函数。
 * @param {string} input
 * @returns {string}
 */
export function sanitizeDirective(input) {
  let s = String(input || "");
  for (const tok of FORBIDDEN_TOKENS) {
    // 转义正则元字符后全局、大小写不敏感地剔除。
    const re = new RegExp(tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    s = s.replace(re, "");
  }
  // 规整：合并多余空白与重复中英文标点。
  s = s
    .replace(/[ \t]{2,}/g, " ")
    .replace(/，{2,}/g, "，")
    .replace(/,{2,}/g, ",")
    .replace(/(，\s*){2,}/g, "，")
    .replace(/^[，,、\s]+/, "")
    .replace(/[，,、\s]+$/, "")
    .trim();
  return s;
}

// 纯函数 FNV-1a（不依赖挂钟 / 随机）：同输入 → 同输出。
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// 确定性画风 / 配色词库（仅美术词，不含人物 / 文字）。由 (world,map) 哈希稳定选取。
const STYLE_BANK = [
  "统一的工笔细描像素游戏画风",
  "统一的手绘水彩俯视画风",
  "统一的复古像素 RPG 画风",
  "统一的清爽扁平矢量画风",
];
const PALETTE_BANK = [
  "暖黄与赭石的黄昏配色，色彩柔和过渡",
  "青绿与米白的清晨配色，色调明亮干净",
  "深蓝与暖橙的夜景配色，灯火点缀、对比克制",
  "草绿与水蓝的自然配色，饱和适中、整洁不杂乱",
];

/**
 * 确定性 art 指令：用世界 / 地图的（清洗后）主题文本 + 由哈希稳定选取的画风 / 配色词，
 * 拼成一条"正上方俯视、统一画风、构图整洁"的指令。无挂钟 / 随机 → 同输入逐字符一致。
 * @param {{worldName?:string, worldDescription?:string, contentLanguage?:string}} world
 * @param {{name?:string, mapDescription?:string, mapPlan?:object}} map
 * @returns {string}
 */
export function buildOfflineArtDirective(world = {}, map = {}) {
  const worldTheme = sanitizeDirective(world.worldName || world.worldDescription || "古风小城");
  const mapTheme = sanitizeDirective(map.name || map.mapDescription || "主街");
  const seed = fnv1a(`${worldTheme}|${mapTheme}`);
  const style = STYLE_BANK[seed % STYLE_BANK.length];
  const palette = PALETTE_BANK[(seed >> 8) % PALETTE_BANK.length];
  const composition =
    map.mapPlan && map.mapPlan.buildingMode === "mostly_enterable"
      ? "中央主体建筑、四周庭院与街巷环绕，构图对称整洁"
      : "一条主街横贯画面、两侧屋舍与摊位排布，构图舒朗、路面清晰不被遮挡";
  const directive = `正上方俯视的${worldTheme}·${mapTheme}场景地图，${composition}，${palette}，${style}，色彩和谐、画面整洁`;
  return sanitizeDirective(directive);
}

// 与既有客户端一致的离线判定（WX_OFFLINE=1 或缺 ORCHESTRATOR key）。
function isOfflineOrchestrator() {
  return process.env.WX_OFFLINE === "1" || !(process.env.ORCHESTRATOR_API_KEY || "");
}

/**
 * 设计一条 art 指令。离线 / 无 key / 失败 → 确定性模板指令；在线 → DeepSeek。
 * 可注入 `chatJSON` 替身用于测试（默认动态 import 真实 orchestrator 客户端）。
 * 永不抛：任何在线失败都回退确定性指令。
 * @param {object} world
 * @param {object} map
 * @param {{ chatJSON?: Function }} [deps]
 * @returns {Promise<string>}
 */
export async function buildArtDirective(world = {}, map = {}, deps = {}) {
  const offline = buildOfflineArtDirective(world, map);
  if (isOfflineOrchestrator() && !deps.chatJSON) {
    return offline;
  }
  try {
    const chatJSON = deps.chatJSON || (await import("../../../orchestrator/src/models/llm-client.mjs")).chatJSON;
    const systemMessage =
      "You are an art director for top-down 2D game maps. Output ONLY a single JSON object " +
      '{"directive": "<one line>"}. The directive describes art style, composition and palette/mood ONLY. ' +
      "It MUST NOT mention any character, person, story or text/letters. Respond in the same language as the world.";
    const userMessage =
      `World: ${world.worldName || ""} — ${world.worldDescription || ""}\n` +
      `Map: ${map.name || ""} — ${map.mapDescription || ""}\n` +
      `Write one clean art directive (style + composition + palette/mood) for a strictly top-down map of this scene.`;
    const raw = await chatJSON({ systemMessage, userMessage, temperature: 0.4, logStep: "art-directive" });
    const directive = sanitizeDirective(raw && typeof raw.directive === "string" ? raw.directive : "");
    return directive || offline;
  } catch {
    // 不泄漏 key / 原始响应；静默降级到确定性指令（不空 catch：此处即处置策略）。
    return offline;
  }
}
