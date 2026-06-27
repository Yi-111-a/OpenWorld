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
import { generateSeamlessQuad, extractEdgeStrip } from "./seam-conditioning.mjs";
import { solveBlockLayout, renderLayoutBackground } from "./quad-layout.mjs";
import { designCoordinatedPrompts } from "./coordinated-prompts.mjs";
import { fitToWorldSize, arkSizeForWorld, imageGenAvailable, skinSkipReason } from "./skin-pipeline.mjs";
import { reviewMapImage } from "./map-review.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../../..");
dotenv.config({ path: join(ROOT, ".env") });

const SEAM_CRITERIA =
  "接缝对齐：本图与提供的相邻块参考条在公共边上，道路 / 河渠 / 街区必须连续延续、无错位、无突变；画风 / 配色 / 比例一致。";
// 结构保持（img2img 关键）：让 AI 严格照参考图的布局上色 → 画面跟随碰撞、接缝坐标天然对齐。
const STRUCTURE_PRESERVE =
  "严格保持参考图中道路、河流、桥、建筑、树林的位置与走向不变，只把这张示意图重绘为精美的手绘水彩俯视像素地图；" +
  "不要移动 / 增删这些结构，土黄色块是道路、蓝色是水、深绿是树林、棕色块是房屋；无人物无文字。";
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
  const { editImage } = await import("./models/gemini-flash-img.mjs");
  const sharp = (await import("sharp")).default;
  const { size } = arkSizeForWorld(W, H);
  process.env.IMAGE_GEN_SIZE = size;

  // 每块接缝边（供边缘契约 + 布局求解）。
  const seamByMap = new Map(design.maps.map((m) => [m.id, []]));
  for (const e of design.mapGraph) if (seamByMap.has(e.fromMapId)) seamByMap.get(e.fromMapId).push(e.fromSide);
  const seamSidesById = new Map(design.maps.map((m) => [m.id, [...new Set(seamByMap.get(m.id))]]));
  const blocks = design.maps.map((m) => ({ id: m.id, name: m.name, mapDescription: m.mapDescription, seamSides: seamSidesById.get(m.id), hasRiver: true }));

  console.log("[seamless-quad] DeepSeek 产协调提示词（统一画风 + 边缘契约）…");
  const prompts = await designCoordinatedPrompts(design, blocks);
  const promptById = new Map(blocks.map((b, i) => [b.id, prompts[i]]));

  // img2img 基底：该块的程序化布局背景（道路/河/建筑在精确碰撞位置）→ AI 照此上色 → 画面跟随碰撞。
  const proceduralBase = (id) => renderLayoutBackground(solveBlockLayout(id, seamSidesById.get(id) || []));

  // 把已生成邻块的真实边条贴到本块基底对应边界（FrameRonin：接缝处从邻块真实画面延续）。
  async function pasteNeighborEdges(baseBuf, refs) {
    if (!refs.length) return baseBuf;
    const comps = [];
    for (const r of refs) {
      if (r.dir === "west") {
        const s = await sharp(r.strip).resize({ height: H }).png().toBuffer();
        comps.push({ input: s, left: 0, top: 0 });
      } else if (r.dir === "east") {
        const s = await sharp(r.strip).resize({ height: H }).png().toBuffer();
        const w = (await sharp(s).metadata()).width || 1;
        comps.push({ input: s, left: W - w, top: 0 });
      } else if (r.dir === "north") {
        const s = await sharp(r.strip).resize({ width: W }).png().toBuffer();
        comps.push({ input: s, left: 0, top: 0 });
      } else {
        const s = await sharp(r.strip).resize({ width: W }).png().toBuffer();
        const hh = (await sharp(s).metadata()).height || 1;
        comps.push({ input: s, left: 0, top: H - hh });
      }
    }
    return sharp(baseBuf).composite(comps).png().toBuffer();
  }

  const skinOne = async (block, refs) => {
    let base = proceduralBase(block.id);
    if (refs && refs.length) base = await pasteNeighborEdges(base, refs);
    const sides = refs && refs.length ? refs.map((r) => r.dir).join("、") : "";
    const seamNote = sides ? `图中 ${sides} 边缘已是相邻块的真实画面，须从该处自然延续。${SEAM_CRITERIA}` : "";
    const instruction = `${promptById.get(block.id) || block.id}。${STRUCTURE_PRESERVE}${seamNote}`;
    const raw = await editImage(instruction, base, { logStep: `quad-skin-${block.id}` });
    return fitToWorldSize(raw, W, H, { sharp });
  };

  console.log(`[seamless-quad] 逐块 img2img-over-layout 出图（Seedream ${size}，结构保持 + FrameRonin 邻块边延续）…`);
  const results = await generateSeamlessQuad({
    genFirst: (block) => skinOne(block, []),
    conditionNext: (block, refs) => skinOne(block, refs),
    reviewSeam: (buf) => reviewMapImage(buf, { extraCriteria: SEAM_CRITERIA }),
    extractStrip: (buf, side) => extractEdgeStrip(buf, side, { sharp }),
    deps: { sharp },
  });

  // 覆盖各块背景（碰撞仍用布局，不变）。
  for (const [id, { buffer, attempts, accepted }] of results) {
    if (!byId.get(id)) continue;
    const bgPath = join(outDir, `map/${id}/06-background.png`);
    if (existsSync(bgPath) && !existsSync(bgPath.replace(/\.png$/, ".procedural.png"))) copyFileSync(bgPath, bgPath.replace(/\.png$/, ".procedural.png"));
    writeFileSync(bgPath, buffer);
    console.log(`[seamless-quad] ✅ ${id} 皮肤已贴合（出图 ${attempts} 次，${accepted ? "接缝通过" : "降级接受"}）。`);
  }
  console.log(`[seamless-quad] 完成。img2img 照布局上色 → 画面跟随碰撞、接缝坐标对齐；碰撞仍来自布局（不会穿墙）。刷新客户端即见。`);
  console.log(`[seamless-quad] 起服：WORLD_DIR=${outDir} npm run dev:server`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
