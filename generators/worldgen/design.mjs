/**
 * 新链路 C · 设计层 (Step 1-3)
 * 一句话 + 网格尺寸 → world-design.json + layout.json。
 *
 * Step 1: LLM 产结构化 WorldDesign（locations/characters）。
 * Step 3: LLM 把地点/角色落到 N×N 网格并写每格出图内容（layout.json）。
 *
 * 复用 orchestrator 的 chatJSON（OpenAI 兼容 chat completions）。
 * 离线可测：WORLDGEN_FAKE=1 或缺 LLM key 时，纯函数确定性兜底，不发网络请求。
 *
 * CLI: node generators/worldgen/design.mjs "一句话" [gridCols] [gridRows]
 */

import { readFileSync, mkdirSync, writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { chatJSON } from "../../orchestrator/src/models/llm-client.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROMPTS_DIR = join(__dirname, "prompts");
const REPO_ROOT = join(__dirname, "../..");

const FIXED_ART_STYLE = "高精细像素艺术 / pixel art";

// ---------- 共享工具 ----------

function loadPrompt(filename, variables = {}) {
  const raw = readFileSync(join(PROMPTS_DIR, filename), "utf-8");
  let result = raw;
  for (const [key, value] of Object.entries(variables)) {
    result = result.replaceAll(`{{${key}}}`, String(value));
  }
  return result;
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

/**
 * 角色数公式（共享契约）：
 * blockCount = gridCols*gridRows；
 * characterCount = clamp(round(blockCount*density), blockCount, blockCount*4)，再 min(_, 24)。
 * 上限从 blockCount*2 放宽到 blockCount*4（2026-07-05，见 spec/030 变更记录）——原上限只允许
 * 每格最多约 2 人，无法满足"每格 N 人"的显式密度需求；24 的绝对硬顶保持不变（角色数越多，
 * 真实精灵图生成的 API 调用越多，故仍需要一个不随 density 失控的安全上限）。
 */
export function computeCounts(gridCols, gridRows, density = 1.5) {
  const blockCount = gridCols * gridRows;
  const raw = Math.round(blockCount * density);
  const characterCount = Math.min(clamp(raw, blockCount, blockCount * 4), 24);
  return { blockCount, characterCount };
}

export function cellKey(row, col) {
  return `cell_${row}_${col}`;
}

export function allCellKeys(gridCols, gridRows) {
  const keys = [];
  for (let r = 0; r < gridRows; r++) {
    for (let c = 0; c < gridCols; c++) {
      keys.push(cellKey(r, c));
    }
  }
  return keys;
}

// 是否走离线兜底（不发网络请求）。
function isOfflineDesign() {
  return process.env.WORLDGEN_FAKE === "1" || !(process.env.ORCHESTRATOR_API_KEY || "");
}

// 纯函数 FNV-1a（不依赖挂钟/随机），保证同输入 → 同输出。
function fnv1aHex(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function detectLanguage(userPrompt) {
  return /[一-鿿]/.test(userPrompt) ? "zh" : "en";
}

// ---------- 离线确定性兜底 ----------

export function buildFakeWorldDesign({ userPrompt, gridCols, gridRows, density }) {
  const { blockCount, characterCount } = computeCounts(gridCols, gridRows, density);
  const lang = detectLanguage(userPrompt);
  const hash = fnv1aHex(`${userPrompt}|${gridCols}x${gridRows}|${density}`);
  const zh = lang === "zh";

  const locations = [];
  for (let i = 0; i < blockCount; i++) {
    const n = i + 1;
    locations.push({
      id: `location_${n}`,
      name: zh ? `地块${n}` : `Block ${n}`,
      theme: zh ? `第${n}块地的主题片段` : `Theme fragment for block ${n}`,
      keyFeatures: zh
        ? [`俯视要素${n}-A`, `俯视要素${n}-B`, `俯视要素${n}-C`]
        : [`top-down feature ${n}-A`, `top-down feature ${n}-B`, `top-down feature ${n}-C`],
    });
  }

  const characters = [];
  for (let i = 0; i < characterCount; i++) {
    const n = i + 1;
    characters.push({
      name: zh ? `角色${n}` : `Character ${n}`,
      role: zh ? `居民${n}` : `Resident ${n}`,
      personality: zh ? `性格特征${n}` : `Personality trait ${n}`,
      appearance: zh
        ? `身份关键词${n} + 短发 + 布衣 + 靛蓝配色`
        : `identity keyword ${n} + short hair + cloth robe + indigo palette`,
      motivation: zh ? `动机${n}` : `Motivation ${n}`,
      socialStyle: zh ? `社交风格${n}` : `Social style ${n}`,
      initialMemories: zh ? [`初始记忆${n}`] : [`initial memory ${n}`],
    });
  }

  return {
    contentLanguage: lang,
    worldName: zh ? `离线世界(${hash})` : `Offline World (${hash})`,
    worldDescription: zh
      ? `根据"${userPrompt}"确定性生成的离线世界。`
      : `Deterministic offline world derived from "${userPrompt}".`,
    worldSocialContext: zh
      ? "居民之间以邻里互助为底色。"
      : "Residents are bound by neighborly mutual aid.",
    globalStyle: {
      artStyle: FIXED_ART_STYLE,
      era: zh ? "架空近世" : "alternate early-modern",
      palette: zh ? "靛蓝, 赭石, 米白, 墨黑" : "indigo, ochre, cream, ink-black",
      mood: zh ? "宁静而略带烟火气" : "calm with a hint of daily bustle",
    },
    gridCols,
    gridRows,
    locations,
    characters,
  };
}

export function buildFakeLayout({ worldDesign, gridCols, gridRows }) {
  const { locations, characters } = worldDesign;
  const keys = allCellKeys(gridCols, gridRows);
  const zh = worldDesign.contentLanguage === "zh";
  const cells = {};

  // 把角色近似均分到各格（每格至少 1 人，尽量 1-2 人）。
  const perCell = keys.map(() => []);
  characters.forEach((ch, idx) => {
    perCell[idx % keys.length].push(ch.name);
  });

  keys.forEach((key, idx) => {
    const loc = locations[idx];
    const [, row, col] = key.split("_");
    cells[key] = {
      area: loc ? loc.name : key,
      content: zh
        ? `本格为『${loc ? loc.name : key}』——从正上方俯视,可见去屋顶的建筑内部与庭院布局,无人物无文字。`
        : `This cell is "${loc ? loc.name : key}" — a top-down, roof-removed view of the building interior and courtyard layout, no figures, no text.`,
      characters: perCell[idx].length > 0 ? perCell[idx] : [],
      edgeNotes: zh
        ? `主路沿第${col}列、水系/院墙沿第${row}行与四邻连续接边。`
        : `Main road continues along column ${col}; water/walls continue along row ${row} into neighbors.`,
    };
  });

  return { cells };
}

// ---------- 校验 ----------

function assert(cond, message) {
  if (!cond) {
    throw new Error(`[worldgen/design] ${message}`);
  }
}

export function validateWorldDesign(design, { blockCount, characterCount }) {
  assert(design && typeof design === "object", "world-design 必须是对象");
  assert(Array.isArray(design.locations), "world-design.locations 必须是数组");
  assert(Array.isArray(design.characters), "world-design.characters 必须是数组");
  assert(
    design.locations.length === blockCount,
    `locations 长度=${design.locations.length},应为 ${blockCount}`,
  );
  assert(
    design.characters.length === characterCount,
    `characters 长度=${design.characters.length},应为 ${characterCount}`,
  );
}

export function validateLayout(layout, { gridCols, gridRows, blockCount }) {
  assert(layout && typeof layout === "object", "layout 必须是对象");
  assert(layout.cells && typeof layout.cells === "object", "layout.cells 必须是对象");
  const expected = new Set(allCellKeys(gridCols, gridRows));
  const actual = Object.keys(layout.cells);
  assert(
    actual.length === blockCount,
    `layout.cells 键数=${actual.length},应为 ${blockCount}`,
  );
  for (const key of expected) {
    assert(
      Object.prototype.hasOwnProperty.call(layout.cells, key),
      `layout.cells 缺少格键 ${key}`,
    );
  }
}

// ---------- 主流程 ----------

/**
 * @param {object} args
 * @param {string} args.userPrompt      用户一句话
 * @param {number} args.gridCols
 * @param {number} args.gridRows
 * @param {number} [args.density=1.5]
 * @param {string} args.outDir          产物目录
 * @returns {Promise<{worldDesignPath:string, layoutPath:string, characterCount:number, blockCount:number}>}
 */
export async function runDesign({ userPrompt, gridCols, gridRows, density = 1.5, outDir }) {
  assert(typeof userPrompt === "string" && userPrompt.length > 0, "userPrompt 必填");
  assert(Number.isInteger(gridCols) && gridCols > 0, "gridCols 必须为正整数");
  assert(Number.isInteger(gridRows) && gridRows > 0, "gridRows 必须为正整数");
  assert(typeof outDir === "string" && outDir.length > 0, "outDir 必填");

  const { blockCount, characterCount } = computeCounts(gridCols, gridRows, density);
  const offline = isOfflineDesign();

  // ---- Step 1: WorldDesign ----
  let worldDesign;
  if (offline) {
    worldDesign = buildFakeWorldDesign({ userPrompt, gridCols, gridRows, density });
  } else {
    const step1System =
      "You output only valid JSON for a top-down pixel-art open-world game design. No markdown, no commentary.";
    const step1User = loadPrompt("worldgen-step1-design.md", {
      userPrompt,
      gridCols,
      gridRows,
      blockCount,
      characterCount,
    });
    worldDesign = await chatJSON({
      systemMessage: step1System,
      userMessage: step1User,
      temperature: 0.4,
      logStep: "worldgen-step1",
    });
  }

  // 强制统一画风 + 回显尺寸（无论来源）。
  worldDesign.globalStyle = worldDesign.globalStyle || {};
  worldDesign.globalStyle.artStyle = FIXED_ART_STYLE;
  worldDesign.gridCols = gridCols;
  worldDesign.gridRows = gridRows;

  validateWorldDesign(worldDesign, { blockCount, characterCount });

  // ---- Step 3: Layout ----
  const lastRow = gridRows - 1;
  const lastCol = gridCols - 1;

  let layout;
  if (offline) {
    layout = buildFakeLayout({ worldDesign, gridCols, gridRows });
  } else {
    const step3System =
      "You output only valid JSON mapping a world design onto an N×N grid. No markdown, no commentary.";
    const step3User = loadPrompt("worldgen-step3-layout.md", {
      worldDesignJson: JSON.stringify(worldDesign),
      gridCols,
      gridRows,
      lastRow,
      lastCol,
      blockCount,
      characterCount,
      charactersPerCell: Math.round(characterCount / blockCount),
    });
    layout = await chatJSON({
      systemMessage: step3System,
      userMessage: step3User,
      temperature: 0.4,
      logStep: "worldgen-step3",
    });
  }

  validateLayout(layout, { gridCols, gridRows, blockCount });

  // ---- 写产物 ----
  mkdirSync(outDir, { recursive: true });
  const worldDesignPath = join(outDir, "world-design.json");
  const layoutPath = join(outDir, "layout.json");
  writeFileSync(worldDesignPath, JSON.stringify(worldDesign, null, 2), "utf-8");
  writeFileSync(layoutPath, JSON.stringify(layout, null, 2), "utf-8");

  return { worldDesignPath, layoutPath, characterCount, blockCount };
}

// ---------- CLI ----------

function timestampRunId() {
  // 仅用于 CLI 目录命名（测量层允许挂钟）。
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(
    d.getUTCHours(),
  )}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}

async function main() {
  const [, , userPrompt, colsArg, rowsArg] = process.argv;
  if (!userPrompt) {
    console.error('用法: node generators/worldgen/design.mjs "一句话" [gridCols] [gridRows]');
    process.exit(1);
  }
  const gridCols = colsArg ? parseInt(colsArg, 10) : 3;
  const gridRows = rowsArg ? parseInt(rowsArg, 10) : 3;
  const runId = timestampRunId();
  const outDir = join(REPO_ROOT, "output", "worldgen-runs", runId);

  const result = await runDesign({ userPrompt, gridCols, gridRows, outDir });
  console.log("[worldgen/design] 完成:");
  console.log("  runId:", runId);
  console.log("  world-design.json:", result.worldDesignPath);
  console.log("  layout.json:", result.layoutPath);
  console.log("  blockCount:", result.blockCount, "characterCount:", result.characterCount);
}

// 仅当作为脚本直接运行时执行 CLI（跨平台：比较规范化后的路径）。
function isRunAsScript() {
  const entry = process.argv[1];
  if (!entry) return false;
  const selfPath = fileURLToPath(import.meta.url).replace(/\\/g, "/").toLowerCase();
  const entryPath = entry.replace(/\\/g, "/").toLowerCase();
  return selfPath === entryPath || selfPath.endsWith("/" + entryPath) || entryPath.endsWith(selfPath);
}

if (isRunAsScript()) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
