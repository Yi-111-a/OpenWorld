// generators/map/src/coordinated-prompts.mjs
// WX-GEN-REQ-005 — 协调多块提示词：一次 LLM 产 N 块共享「画风圣经」+ 各自「边缘契约」的 art 指令，
// 使邻块在接缝处道路/河自然延续、全块画风统一。离线/无 key/失败 → 确定性回退。输出经 sanitizeDirective 清洗。
//
// 红线：只产美术指令（无人物/剧情/文字）；LLM 不碰坐标/碰撞真值；离线确定性。

import { sanitizeDirective } from "./art-directive.mjs";

const SIDE_ZH = { north: "上边", south: "下边", east: "右边", west: "左边" };

// 确定性画风圣经（同一世界全块共用一句，钉死风格/配色/季节/俯视/比例）。
function styleBible(world) {
  const theme = sanitizeDirective(world?.worldName || world?.worldDescription || "原野");
  return `统一的手绘水彩俯视像素地图画风，严格正上方俯视，暖绿与土黄的自然配色、晴日柔光，线条干净、画面整洁、tile 比例一致；主题：${theme}`;
}

// 由块的接缝边 + 布局派生「边缘契约」描述（哪条边有主路/河出入画、要与邻块延续）。
function edgeContract(block) {
  const seams = Array.isArray(block.seamSides) ? block.seamSides.filter((s) => SIDE_ZH[s]) : [];
  if (seams.length === 0) return "四边为自然边界，无道路出画。";
  const parts = seams.map((s) => `${SIDE_ZH[s]}有一条主路在该边中点出画、需与相邻地块的道路在接缝处连续对齐、自然延续`);
  const riverNote = block.hasRiver ? "一条河渠斜贯本块、与主路相交处架桥；河需与相邻地块的水系走向衔接。" : "";
  return `${parts.join("；")}。${riverNote}`;
}

/**
 * 确定性回退：每块 = 画风圣经 + 该块场景 + 边缘契约。同输入逐字符一致、无违禁词。
 * @param {object} world
 * @param {Array<{id,name?,mapDescription?,seamSides?,hasRiver?}>} blocks
 * @returns {string[]}
 */
export function buildOfflineCoordinatedPrompts(world, blocks) {
  const bible = styleBible(world);
  return blocks.map((b) => {
    const scene = sanitizeDirective(b.name || b.mapDescription || b.id);
    const contract = edgeContract(b);
    return sanitizeDirective(`${bible}。本块为「${scene}」场景地图，构图舒朗、路面清晰不被遮挡。接缝契约：${contract}`);
  });
}

function isOfflineOrchestrator() {
  return process.env.WX_OFFLINE === "1" || !(process.env.ORCHESTRATOR_API_KEY || "");
}

/**
 * 设计 N 块协调提示词。离线/无 key/失败 → 确定性回退；在线 → 一次 DeepSeek 调用产 N 块。
 * 可注入 chatJSON 替身。永不抛：任何失败回退确定性。
 * @returns {Promise<string[]>}  长度 == blocks.length
 */
export async function designCoordinatedPrompts(world, blocks, deps = {}) {
  const offline = buildOfflineCoordinatedPrompts(world, blocks);
  if (isOfflineOrchestrator() && !deps.chatJSON) return offline;
  try {
    const chatJSON = deps.chatJSON || (await import("../../../orchestrator/src/models/llm-client.mjs")).chatJSON;
    const bible = styleBible(world);
    const blockSpec = blocks
      .map((b, i) => `#${i} id=${b.id} 场景=${b.name || b.mapDescription || b.id} 接缝=${edgeContract(b)}`)
      .join("\n");
    const systemMessage =
      "You are an art director for a SEAMLESS multi-tile top-down 2D game world. " +
      'Output ONLY JSON {"prompts": ["<one line per block, in input order>"]}. ' +
      "Every block MUST share the SAME art style/palette (the style bible). Each block's line MUST describe its edges so neighbors connect seamlessly. " +
      "NO characters, people, story, or text/letters anywhere.";
    const userMessage = `Style bible (share verbatim across all blocks): ${bible}\nBlocks (keep order):\n${blockSpec}\nWrite one coordinated art directive per block.`;
    const raw = await chatJSON({ systemMessage, userMessage, temperature: 0.4, logStep: "coordinated-prompts" });
    const arr = raw && Array.isArray(raw.prompts) ? raw.prompts : null;
    if (!arr || arr.length !== blocks.length) return offline;
    const cleaned = arr.map((p, i) => sanitizeDirective(typeof p === "string" ? p : "") || offline[i]);
    return cleaned;
  } catch {
    return offline;
  }
}

export { styleBible, edgeContract };
