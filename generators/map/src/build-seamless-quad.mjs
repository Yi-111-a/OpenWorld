// generators/map/src/build-seamless-quad.mjs
// 一键产出可玩的无缝 2×2 大世界：
//   (1) writeLayoutQuadWorld（始终）：布局优先大地图（344×192）+ 同源碰撞 + 程序化背景（所见即所走、可玩可穿行）。
//   (2) 若具备 IMAGE_GEN key（env 门控）：DeepSeek 协调提示词（统一画风 + 边缘契约）→ 逐块出图
//       （优先 Ark 图生图条件生成、失败降级 text-to-image）→ 缩放贴合覆盖各块背景皮肤（碰撞仍用布局，不变）。
// 无 key / WX_OFFLINE=1 → 只做 (1)。真实路径不进 CI、不泄漏 key、可降级。
//
// 用法：node generators/map/src/build-seamless-quad.mjs [outDirName]

import dotenv from "dotenv";
import { writeFileSync, existsSync, copyFileSync } from "fs";
import { join, dirname, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { writeLayoutQuadWorld, buildQuadMapDesign, defaultQuadDesign } from "./quad-world-runner.mjs";
import { generateSeamlessQuad, buildConditioner, extractEdgeStrip } from "./seam-conditioning.mjs";
import { designCoordinatedPrompts } from "./coordinated-prompts.mjs";
import { assembleMapPrompt, fitToWorldSize, arkSizeForWorld, imageGenAvailable, skinSkipReason } from "./skin-pipeline.mjs";
import { reviewMapImage } from "./map-review.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../../..");
dotenv.config({ path: join(ROOT, ".env") });

const SEAM_CRITERIA =
  "接缝对齐：本图与提供的相邻块参考条在公共边上，道路 / 河渠 / 街区必须连续延续、无错位、无突变；画风 / 配色 / 比例一致。";
const W = 2752;
const H = 1536;

async function main() {
  const outName = process.argv[2] || "world-quad-layout";
  const outDir = join(ROOT, "output", "worlds", outName);
  const quad = defaultQuadDesign();
  const design = buildQuadMapDesign(quad);
  const byId = new Map(design.maps.map((m) => [m.id, m]));

  // (1) 布局优先大地图（始终）。
  console.log(`[seamless-quad] 拼装布局优先大地图 2×2（344×192，同源碰撞）→ ${outDir}`);
  await writeLayoutQuadWorld(quad, outDir);
  console.log("[seamless-quad] ✅ 大地图就绪（程序化背景、所见即所走、可玩可穿行）。");

  if (!imageGenAvailable()) {
    console.log(`[seamless-quad] ${skinSkipReason()} —— 跳过真实皮肤（保留程序化背景）。`);
    console.log(`[seamless-quad] 起服：WORLD_DIR=${outDir} npm run dev:server`);
    return;
  }

  // (2) 真实精美皮肤（env 门控）。
  const { generateImage, editImage } = await import("./models/gemini-flash-img.mjs");
  const sharp = (await import("sharp")).default;
  const { size } = arkSizeForWorld(W, H);
  process.env.IMAGE_GEN_SIZE = size;

  // 每块接缝边（供边缘契约）。
  const seamByMap = new Map(design.maps.map((m) => [m.id, []]));
  for (const e of design.mapGraph) if (seamByMap.has(e.fromMapId)) seamByMap.get(e.fromMapId).push(e.fromSide);
  const blocks = design.maps.map((m) => ({ id: m.id, name: m.name, mapDescription: m.mapDescription, seamSides: [...new Set(seamByMap.get(m.id))], hasRiver: true }));

  console.log("[seamless-quad] DeepSeek 产协调提示词（统一画风 + 边缘契约）…");
  const prompts = await designCoordinatedPrompts(design, blocks);
  const promptById = new Map(blocks.map((b, i) => [b.id, prompts[i]]));

  const textToImageFor = (id) => assembleMapPrompt(promptById.get(id) || id, { originalUserPrompt: design.worldDescription });

  // 拼接多条参考窄条为一张参考图（供 Ark 图生图）。
  async function stitchRefs(refs) {
    if (refs.length === 0) return Buffer.alloc(0);
    if (refs.length === 1) return refs[0].strip;
    const norm = await Promise.all(refs.map((r) => sharp(r.strip).resize({ height: 256 }).png().toBuffer()));
    const widths = await Promise.all(norm.map((b) => sharp(b).metadata().then((m) => m.width || 1)));
    const totalW = widths.reduce((a, b) => a + b, 0);
    let left = 0;
    const comp = [];
    for (let i = 0; i < norm.length; i++) { comp.push({ input: norm[i], left, top: 0 }); left += widths[i]; }
    return sharp({ create: { width: totalW, height: 256, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(comp).png().toBuffer();
  }
  const instructionFor = (block, refs) => {
    const sides = refs.map((r) => r.dir).join("、");
    return `${promptById.get(block.id) || block.id}。与参考图在 ${sides} 接缝处连续延续。${SEAM_CRITERIA}`;
  };

  console.log(`[seamless-quad] 逐块出图（Seedream ${size}，优先 Ark 图生图、失败降级 text-to-image，Gemini 接缝审查可降级）…`);
  const results = await generateSeamlessQuad({
    genFirst: async (block) => generateImage(textToImageFor(block.id), { aspectRatio: "custom", logStep: `quad-${block.id}` }),
    conditionNext: buildConditioner({
      editImage: (instruction, reference) => editImage(instruction, reference, { logStep: "quad-cond" }),
      textToImage: (instruction) => generateImage(instruction, { aspectRatio: "custom", logStep: "quad-cond-t2i" }),
      stitchRefs,
      instructionFor,
    }),
    reviewSeam: (buf) => reviewMapImage(buf, { extraCriteria: SEAM_CRITERIA }),
    extractStrip: (buf, side) => extractEdgeStrip(buf, side, { sharp }),
    deps: { sharp },
  });

  // 缩放贴合 + 覆盖各块背景（碰撞仍用布局，不变）。
  for (const [id, { buffer, attempts, accepted }] of results) {
    const bgRel = byId.get(id) ? `map/${id}/06-background.png` : null;
    if (!bgRel) continue;
    const bgPath = join(outDir, bgRel);
    const fitted = await fitToWorldSize(buffer, W, H, { sharp });
    if (existsSync(bgPath) && !existsSync(bgPath.replace(/\.png$/, ".procedural.png"))) copyFileSync(bgPath, bgPath.replace(/\.png$/, ".procedural.png"));
    writeFileSync(bgPath, fitted);
    console.log(`[seamless-quad] ✅ ${id} 皮肤已贴合（出图 ${attempts} 次，${accepted ? "接缝通过" : "降级接受"}）。`);
  }
  console.log(`[seamless-quad] 完成。碰撞仍来自布局（不会穿墙）；刷新客户端即见精美皮肤。`);
  console.log(`[seamless-quad] 起服：WORLD_DIR=${outDir} npm run dev:server`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
