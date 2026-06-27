// generators/map/src/seam-conditioning.mjs
// WX-MAP-REQ-009 — 无缝条件生成（FrameRonin 式）：先出 (0,0)，再以**已生成邻块朝向本块那条边的窄条**为参考，
// 条件生成相邻块，使道路 / 河渠 / 街区在接缝处连续对齐；Gemini 审查额外校验"接缝对齐"，不过则重出（≤3）、降级。
// 顺序 (0,0)→(0,1)→(1,0)→(1,1)。纯编排 + 依赖注入；真实路径（Seedream editImage / Gemini / sharp）env 门控、不进 CI、不泄漏 key。

import { bakeWithReview } from "./bake-with-review.mjs";
import { quadId } from "./quad-world-runner.mjs";

// 相对方位 → 邻块朝向本块的边（取邻块该边的窄条做参考）。
// 若邻块在本块的 WEST，则参考邻块的 EAST 边；NORTH→邻块 SOUTH 边；以此类推。
const OPPOSITE = { north: "south", south: "north", east: "west", west: "east" };

/**
 * 生成顺序 + 每块的"已生成邻块"（含取邻块哪条边做参考）。
 * @returns {Array<{ id:string, row:number, col:number, first:boolean, neighbors:Array<{ id:string, dir:string, neighborEdgeSide:string }> }>}
 */
export function seamGenerationOrder() {
  const order = [
    { row: 0, col: 0 },
    { row: 0, col: 1 },
    { row: 1, col: 0 },
    { row: 1, col: 1 },
  ];
  const generated = new Set();
  const out = [];
  for (const { row, col } of order) {
    const id = quadId(row, col);
    // 本块的四邻（仅取已生成者作条件参考）。dir = 邻块相对本块的方位。
    const candidates = [
      { dir: "west", id: quadId(row, col - 1), valid: col - 1 >= 0 },
      { dir: "north", id: quadId(row - 1, col), valid: row - 1 >= 0 },
      { dir: "east", id: quadId(row, col + 1), valid: col + 1 <= 1 },
      { dir: "south", id: quadId(row + 1, col), valid: row + 1 <= 1 },
    ];
    const neighbors = candidates
      .filter((c) => c.valid && generated.has(c.id))
      .map((c) => ({ id: c.id, dir: c.dir, neighborEdgeSide: OPPOSITE[c.dir] }));
    out.push({ id, row, col, first: generated.size === 0, neighbors });
    generated.add(id);
  }
  return out;
}

/**
 * 裁出一张图某侧的窄条作为接缝参考。sharp 由调用方注入（默认动态 import）。
 * @param {Buffer} buffer
 * @param {"north"|"south"|"east"|"west"} side
 * @param {{ sharp?: Function, stripFraction?: number, dims?: {width:number,height:number} }} [deps]
 * @returns {Promise<Buffer>}
 */
export async function extractEdgeStrip(buffer, side, deps = {}) {
  const sharp = deps.sharp || (await import("sharp")).default;
  const stripFraction = deps.stripFraction || 0.12;
  let width = deps.dims?.width;
  let height = deps.dims?.height;
  if (!(width > 0) || !(height > 0)) {
    const meta = await sharp(buffer).metadata();
    width = meta.width;
    height = meta.height;
  }
  const band = Math.max(1, Math.round(Math.min(width, height) * stripFraction));
  let region;
  if (side === "north") region = { left: 0, top: 0, width, height: band };
  else if (side === "south") region = { left: 0, top: height - band, width, height: band };
  else if (side === "west") region = { left: 0, top: 0, width: band, height };
  else region = { left: width - band, top: 0, width: band, height }; // east
  return sharp(buffer).extract(region).png().toBuffer();
}

/**
 * 无缝 2×2 条件生成编排（依赖注入）。
 * @param {object} opts
 * @param {(block:object)=>Promise<Buffer>} opts.genFirst                     生成首块 (0,0)（Phase 5 管线）
 * @param {(block:object, refs:Array, prompt:string, attempt:number)=>Promise<Buffer>} opts.conditionNext  以邻块参考条条件生成本块（Seedream editImage）
 * @param {(buffer:Buffer, refs:Array, attempt:number)=>Promise<{pass:boolean,promptAdjustments?:string,issues?:string[],degraded?:boolean}>} opts.reviewSeam  接缝对齐审查（Gemini）
 * @param {(buffer:Buffer, side:string)=>Promise<Buffer>} [opts.extractStrip]  默认 extractEdgeStrip（含 sharp）
 * @param {number} [opts.maxAttempts=3]
 * @returns {Promise<Map<string,{ buffer:Buffer, attempts:number, accepted:boolean }>>}
 */
/**
 * 构造一个带降级的 conditionNext：先试 Ark 图生图（editImage + 邻块拼接参考图），
 * 失败/不支持 → 降级为 text-to-image（textToImage(instruction)）。永不抛（降级即继续）。
 * @param {object} d
 * @param {(instruction:string, reference:Buffer)=>Promise<Buffer>} d.editImage
 * @param {(instruction:string, attempt:number)=>Promise<Buffer>} d.textToImage
 * @param {(refs:Array)=>Promise<Buffer>} d.stitchRefs   把多条参考窄条拼成一张参考图
 * @param {(block:object, refs:Array)=>string} d.instructionFor
 * @returns {(block:object, refs:Array, prompt:string, attempt:number)=>Promise<Buffer>}
 */
export function buildConditioner({ editImage, textToImage, stitchRefs, instructionFor }) {
  return async (block, refs, prompt, attempt) => {
    const instruction = instructionFor(block, refs);
    try {
      const reference = await stitchRefs(refs);
      return await editImage(instruction, reference);
    } catch {
      // Ark 图生图不支持/失败 → 降级 text-to-image（协调提示词），不抛、不卡。
      return textToImage(instruction, attempt);
    }
  };
}

export async function generateSeamlessQuad({ genFirst, conditionNext, reviewSeam, extractStrip, maxAttempts = 3, deps = {} }) {
  if (typeof genFirst !== "function") throw new Error("generateSeamlessQuad: genFirst 必须为函数");
  if (typeof conditionNext !== "function") throw new Error("generateSeamlessQuad: conditionNext 必须为函数");
  if (typeof reviewSeam !== "function") throw new Error("generateSeamlessQuad: reviewSeam 必须为函数");
  const stripFn = extractStrip || ((buf, side) => extractEdgeStrip(buf, side, deps));

  const results = new Map();
  for (const block of seamGenerationOrder()) {
    if (block.first) {
      const buffer = await genFirst(block);
      results.set(block.id, { buffer, attempts: 1, accepted: true });
      continue;
    }
    // 收集本块全部已生成邻块的参考条（朝向本块那条边的窄条）。
    const refs = [];
    for (const n of block.neighbors) {
      const neighbor = results.get(n.id);
      if (!neighbor) continue;
      const strip = await stripFn(neighbor.buffer, n.neighborEdgeSide);
      refs.push({ id: n.id, dir: n.dir, neighborEdgeSide: n.neighborEdgeSide, strip });
    }
    const baked = await bakeWithReview({
      basePrompt: block.id,
      genImage: (prompt, attempt) => conditionNext(block, refs, prompt, attempt),
      reviewImage: (buffer, attempt) => reviewSeam(buffer, refs, attempt),
      maxAttempts,
    });
    results.set(block.id, { buffer: baked.buffer, attempts: baked.attempts, accepted: baked.accepted });
  }
  return results;
}
