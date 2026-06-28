// generators/map/src/skin-pipeline.mjs
// WX-GEN-REQ-002 / 004 — 出图管线的"提示词拼装 + 出图门控 + 缩放贴合"段。
// 串起设计层（art-directive）+ 审查重出（bake-with-review）成一条可复用、env 门控、可降级的管线，
// 把结果缩放为背景皮肤覆盖 06-background.png（碰撞 / 可走仍来自 05-walkable-grid.json，不变）。

import { writeFileSync, existsSync, copyFileSync } from "fs";
import { join } from "path";
import { buildMapPrompt } from "./real-map-image.mjs";
import { buildArtDirective } from "./art-directive.mjs";
import { bakeWithReview } from "./bake-with-review.mjs";
import { reviewMapImage } from "./map-review.mjs";

const ARK_MIN_PX = 3686400; // Seedream 5.0 像素下限。

/**
 * 由目标世界尺寸算一个 ≥Seedream 下限、与 W:H 同比例、长宽均 16 对齐的出图尺寸。
 * 纯函数、确定性。
 * @returns {{ size:string, width:number, height:number }}
 */
export function arkSizeForWorld(W, H) {
  if (!(W > 0) || !(H > 0)) throw new Error("arkSizeForWorld: W/H 必须为正数");
  const s = Math.max(1, Math.sqrt(ARK_MIN_PX / (W * H)));
  let aw = Math.ceil((W * s) / 16) * 16;
  let ah = Math.ceil((H * s) / 16) * 16;
  // 像素总数兜底（极端比例下补齐到下限，仍保持比例对齐）。
  let guard = 0;
  while (aw * ah < ARK_MIN_PX && guard++ < 1000) {
    aw += 16;
    ah = Math.ceil((aw * H) / W / 16) * 16;
  }
  return { size: `${aw}x${ah}`, width: aw, height: ah };
}

/**
 * 把 art 指令套原版 step1-map-generation.md 模板（17 条硬约束）成完整出图提示词。
 * @param {string} directive  art 指令
 * @param {{ originalUserPrompt?:string }} [opts]
 */
export function assembleMapPrompt(directive, opts = {}) {
  return buildMapPrompt(directive, opts);
}

// 是否具备真实出图能力（无 → 跳过、保留程序化背景）。
export function imageGenAvailable() {
  return process.env.WX_OFFLINE !== "1" && !!(process.env.IMAGE_GEN_API_KEY || "");
}

/** 无 key 时的跳过原因（供 CLI / 调用方决定回退程序化背景）。 */
export function skinSkipReason() {
  if (process.env.WX_OFFLINE === "1") return "WX_OFFLINE=1：跳过真实出图（用程序化背景）";
  if (!process.env.IMAGE_GEN_API_KEY) return "未配置 IMAGE_GEN_API_KEY：跳过真实出图（用程序化背景）";
  return null;
}

/**
 * 把一张源图缩放贴合到目标世界尺寸（fit:fill，比例已对齐 → 不变形）。
 * sharp 由调用方注入（默认动态 import）以便测试。返回 PNG Buffer。
 * @param {Buffer} sourceBuffer
 * @param {number} W
 * @param {number} H
 * @param {{ sharp?: Function }} [deps]
 * @returns {Promise<Buffer>}
 */
export async function fitToWorldSize(sourceBuffer, W, H, deps = {}) {
  const sharp = deps.sharp || (await import("sharp")).default;
  return sharp(sourceBuffer).resize(W, H, { fit: "fill" }).png().toBuffer();
}

/**
 * 完整出图管线（依赖注入，env 门控、可降级）：
 *   设计 art 指令 → 套模板 → 出图+审查重出（≤3）→ 缩放贴合到 (W,H)。
 * 真实路径由 CLI 注入 genImage(Seedream) / reviewImage(Gemini) / sharp；测试注入替身。
 * @returns {Promise<{ buffer:Buffer, directive:string, attempts:number, accepted:boolean }>}
 */
export async function skinMapImage({ world, map, worldSize, genImage, reviewImage, deps = {} }) {
  const directive = await buildArtDirective(world, map, deps);
  const prompt = assembleMapPrompt(directive, { originalUserPrompt: world?.worldDescription || "" });
  const review = reviewImage || ((buf, attempt) => reviewMapImage(buf, { attempt }, deps));
  const baked = await bakeWithReview({ basePrompt: prompt, genImage, reviewImage: review, maxAttempts: 3 });
  const { width, height } = worldSize;
  const fitted = await fitToWorldSize(baked.buffer, width, height, deps);
  return { buffer: fitted, directive, attempts: baked.attempts, accepted: baked.accepted };
}

/**
 * 把出图皮肤贴进一个已存在地图目录：出图→审查重出→缩放贴合→覆盖背景；
 * 备份程序化背景为 *.procedural.png；**绝不读写 walkable grid 文件**（碰撞不变）。依赖注入。
 * @returns {Promise<{ changed:boolean, directive:string, attempts:number, accepted:boolean, backgroundPath:string }>}
 */
export async function applyBackgroundSkin({
  mapDir,
  bgFileName = "06-background.png",
  world,
  map,
  worldSize,
  genImage,
  reviewImage,
  deps = {},
}) {
  const { buffer, directive, attempts, accepted } = await skinMapImage({
    world,
    map,
    worldSize,
    genImage,
    reviewImage,
    deps,
  });
  const bgPath = join(mapDir, bgFileName);
  const proceduralBackup = bgPath.replace(/\.png$/, ".procedural.png");
  if (existsSync(bgPath) && !existsSync(proceduralBackup)) {
    copyFileSync(bgPath, proceduralBackup);
  }
  writeFileSync(bgPath, buffer);
  return { changed: true, directive, attempts, accepted, backgroundPath: bgPath };
}
