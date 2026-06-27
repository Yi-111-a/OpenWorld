// generators/map/src/build-seamless-quad.mjs
// WX-MAP-REQ-008/009/010 — 一键产出可玩的无缝 2×2 大世界：
//   (1) 确定性拼装 writeQuadWorld（始终执行，离线即得可玩世界、程序化背景）；
//   (2) 若具备 IMAGE_GEN key（env 门控）：FrameRonin 式邻块条件生成四块连续背景 → 缩放贴合覆盖各块背景皮肤（可降级）。
// 无 key / WX_OFFLINE=1 → 只做 (1)，保留程序化背景。真实路径不进 CI、不泄漏 key。
//
// 用法：node generators/map/src/build-seamless-quad.mjs [outDirName]

import dotenv from "dotenv";
import { writeFileSync, existsSync, copyFileSync } from "fs";
import { join, dirname, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { writeQuadWorld, defaultQuadDesign, buildQuadMapDesign } from "./quad-world-runner.mjs";
import { generateSeamlessQuad } from "./seam-conditioning.mjs";
import { skinMapImage, fitToWorldSize, arkSizeForWorld, imageGenAvailable, skinSkipReason } from "./skin-pipeline.mjs";
import { reviewMapImage } from "./map-review.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../../..");
dotenv.config({ path: join(ROOT, ".env") });

const SEAM_CRITERIA =
  "接缝对齐：本图与提供的相邻块参考条在公共边上，道路 / 河渠 / 街区必须连续延续、无错位、无突变；画风 / 配色 / 比例一致。";

async function main() {
  const outName = process.argv[2] || "world-seamless-quad";
  const outDir = join(ROOT, "output", "worlds", outName);
  const quad = defaultQuadDesign();
  const design = buildQuadMapDesign(quad);
  const byId = new Map(design.maps.map((m) => [m.id, m]));

  // (1) 确定性拼装（始终）。
  console.log(`[seamless-quad] 拼装确定性 2×2 世界 → ${outDir}`);
  await writeQuadWorld(quad, outDir);
  console.log("[seamless-quad] ✅ 确定性世界就绪（程序化背景，可玩、可穿行）。");

  // (2) 真实无缝皮肤（env 门控、可降级）。
  if (!imageGenAvailable()) {
    console.log(`[seamless-quad] ${skinSkipReason()} —— 跳过真实接缝皮肤（保留程序化背景）。`);
    console.log(`[seamless-quad] 起服：WORLD_DIR=${outDir} npm run dev:server`);
    return;
  }

  const { generateImage, editImage } = await import("./models/gemini-flash-img.mjs");
  const sharp = (await import("sharp")).default;
  const W = 1600;
  const H = 1024;
  const { size } = arkSizeForWorld(W, H);
  process.env.IMAGE_GEN_SIZE = size;

  // 把多条参考窄条横向拼成一张参考图（供 editImage 单图条件）。
  async function stitchRefs(refs) {
    if (refs.length === 1) return refs[0].strip;
    const metas = await Promise.all(refs.map((r) => sharp(r.strip).metadata()));
    const maxH = Math.max(...metas.map((m) => m.height || 1));
    const norm = await Promise.all(refs.map((r) => sharp(r.strip).resize({ height: maxH }).png().toBuffer()));
    const widths = await Promise.all(norm.map((b) => sharp(b).metadata().then((m) => m.width || 1)));
    const totalW = widths.reduce((a, b) => a + b, 0);
    let left = 0;
    const composites = [];
    for (let i = 0; i < norm.length; i++) {
      composites.push({ input: norm[i], left, top: 0 });
      left += widths[i];
    }
    return sharp({ create: { width: totalW, height: maxH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite(composites)
      .png()
      .toBuffer();
  }

  console.log(`[seamless-quad] FrameRonin 式条件生成四块连续背景（Seedream ${size}，Gemini 接缝审查≤3）…`);
  const results = await generateSeamlessQuad({
    genFirst: async (block) => {
      const map = byId.get(block.id);
      const { buffer } = await skinMapImage({
        world: design,
        map,
        worldSize: { width: W, height: H },
        genImage: (prompt) => generateImage(prompt, { aspectRatio: "custom", logStep: `quad-${block.id}` }),
        reviewImage: (buf) => reviewMapImage(buf, {}),
        deps: { sharp },
      });
      return buffer; // 已缩放到 (W,H)。
    },
    conditionNext: async (block, refs) => {
      const map = byId.get(block.id);
      const reference = await stitchRefs(refs);
      const sides = refs.map((r) => r.dir).join("、");
      const instruction =
        `正上方俯视的 ${map?.name || block.id} 场景地图，与参考图在 ${sides} 接缝处道路 / 河渠 / 街区连续延续、` +
        `画风配色一致、无人物无文字、路面清晰。${SEAM_CRITERIA}`;
      const raw = await editImage(instruction, reference, { logStep: `quad-cond-${block.id}` });
      return fitToWorldSize(raw, W, H, { sharp });
    },
    reviewSeam: (buf) => reviewMapImage(buf, { extraCriteria: SEAM_CRITERIA }),
    deps: { sharp },
  });

  // 贴合并覆盖各块背景（备份程序化图）。
  for (const [id, { buffer, attempts, accepted }] of results) {
    const map = byId.get(id);
    const bgRel = map?.assets?.background || `map/${id}/06-background.png`;
    const bgPath = join(outDir, bgRel);
    const fitted = await fitToWorldSize(buffer, W, H, { sharp });
    if (existsSync(bgPath) && !existsSync(bgPath.replace(/\.png$/, ".procedural.png"))) {
      copyFileSync(bgPath, bgPath.replace(/\.png$/, ".procedural.png"));
    }
    writeFileSync(bgPath, fitted);
    console.log(`[seamless-quad] ✅ ${id} 接缝背景已贴合（条件生成 ${attempts} 次，${accepted ? "接缝通过" : "降级接受"}）。`);
  }
  console.log(`[seamless-quad] 完成。起服：WORLD_DIR=${outDir} npm run dev:server`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
