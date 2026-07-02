// generators/map/prompts/load-prompts.mjs
// WX-GEN-REQ-016 — 出图硬约束提示词外部化的同步读取器（纯函数、无 IO 副作用、无网络）。
//
// 三个出图模块（grid-global-seamless-skin / grid-style / map-review）在模块加载时同步读
// 本目录的 prompts.json，取出各自的提示词块；读取或 JSON 解析失败 → 返回 null，由调用方回退到
// 模块内保留的内置常量（fallback），不抛异常、不降级出图能力。
//
// 设计要点：
//   - 路径用 import.meta.url 推导（默认 ./prompts.json），不用绝对路径；测试可注入坏路径验证回退。
//   - 读取失败/解析失败/结构非法 → 返回 null（调用方各自 fallback），永不抛。
//   - 提供 getBlock(blocks, key, fallback)：blocks 缺失或该 key 缺失 → 返回 fallback。
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PROMPTS_PATH = join(__dirname, "prompts.json");

/**
 * 同步读取 + 解析 prompts.json 的 blocks 表。永不抛。
 * @param {string} [jsonPath] 可注入路径（测试用坏路径验证回退）；缺省用同目录 prompts.json。
 * @returns {Record<string,string> | null} blocks 表；读取/解析/结构非法 → null。
 */
export function loadPromptBlocks(jsonPath = DEFAULT_PROMPTS_PATH) {
  let text;
  try {
    text = readFileSync(jsonPath, "utf8");
  } catch {
    return null; // 文件不存在/不可读 → 调用方 fallback
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null; // JSON 损坏 → 调用方 fallback
  }
  if (!parsed || typeof parsed !== "object" || !parsed.blocks || typeof parsed.blocks !== "object") {
    return null; // 结构非法 → 调用方 fallback
  }
  return parsed.blocks;
}

/**
 * 取单个块；blocks 为 null / 该 key 不存在或非字符串 → 返回 fallback。
 * @param {Record<string,string>|null} blocks
 * @param {string} key
 * @param {string} fallback 模块内保留的内置常量
 * @returns {string}
 */
export function getBlock(blocks, key, fallback) {
  if (blocks && typeof blocks[key] === "string") return blocks[key];
  return fallback;
}
