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
import { solveBlockLayout, renderCombinedLayoutBackground } from "./quad-layout.mjs";
import { designCoordinatedPrompts } from "./coordinated-prompts.mjs";
import { imageGenAvailable, skinSkipReason } from "./skin-pipeline.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../../..");
dotenv.config({ path: join(ROOT, ".env") });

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

  // (2) 真实精美皮肤（env 门控）：**整图切块**——四块拼一整张 → 一次 img2img → 等分切回 4 块 → 贴皮（碰撞仍用布局）。
  //     一张图切片 → 相邻块边逐像素一致 → 零接缝。
  const { editImage } = await import("./models/gemini-flash-img.mjs");
  const sharp = (await import("sharp")).default;

  // 每块接缝边 → 布局 → 2×2 排列。
  const seamByMap = new Map(design.maps.map((m) => [m.id, []]));
  for (const e of design.mapGraph) if (seamByMap.has(e.fromMapId)) seamByMap.get(e.fromMapId).push(e.fromSide);
  const seamSidesById = new Map(design.maps.map((m) => [m.id, [...new Set(seamByMap.get(m.id))]]));
  const layoutOf = (id) => solveBlockLayout(id, seamSidesById.get(id) || []);
  const grid2x2 = [
    [layoutOf("q_0_0"), layoutOf("q_0_1")],
    [layoutOf("q_1_0"), layoutOf("q_1_1")],
  ];

  // 协调画风圣经（一句覆盖整张）。
  const blocks = design.maps.map((m) => ({ id: m.id, name: m.name, mapDescription: m.mapDescription, seamSides: seamSidesById.get(m.id), hasRiver: true }));
  console.log("[seamless-quad] DeepSeek 产协调画风圣经…");
  const prompts = await designCoordinatedPrompts(design, blocks);
  const bible = prompts[0] || design.worldName;

  // 整张程序化大图（5504×3072）→ 降采样到 Seedream 尺寸作 img2img 基底。
  const combinedPng = renderCombinedLayoutBackground(grid2x2);
  const GEN_W = 4096;
  const GEN_H = 2288; // ≈ 2×2 比例 5504:3072
  process.env.IMAGE_GEN_SIZE = `${GEN_W}x${GEN_H}`;
  const base = await sharp(combinedPng).resize(GEN_W, GEN_H, { fit: "fill" }).png().toBuffer();
  const instruction =
    `把这张 2×2 大地图示意图重绘为一整张精美连续的手绘水彩俯视像素地图，四区无缝连续、风格统一。${bible}。${STRUCTURE_PRESERVE}`;

  console.log(`[seamless-quad] 整图 img2img（Seedream ${GEN_W}x${GEN_H}，一次出图保无缝）…`);
  let aiBig;
  try {
    aiBig = await editImage(instruction, base, { logStep: "combined-skin" });
  } catch (e) {
    console.error(`[seamless-quad] ❌ 整图出图失败：${e.message}（保留程序化背景）`);
    return;
  }

  // 等分切回 4 块 → 每块缩放到世界尺寸 → 覆盖背景（碰撞不变）。
  const am = await sharp(aiBig).metadata();
  const halfW = Math.floor(am.width / 2);
  const halfH = Math.floor(am.height / 2);
  for (const [id, r, c] of [["q_0_0", 0, 0], ["q_0_1", 0, 1], ["q_1_0", 1, 0], ["q_1_1", 1, 1]]) {
    if (!byId.get(id)) continue;
    const quad = await sharp(aiBig)
      .extract({ left: c * halfW, top: r * halfH, width: halfW, height: halfH })
      .resize(W, H, { fit: "fill" })
      .png()
      .toBuffer();
    const bgPath = join(outDir, `map/${id}/06-background.png`);
    if (existsSync(bgPath) && !existsSync(bgPath.replace(/\.png$/, ".procedural.png"))) copyFileSync(bgPath, bgPath.replace(/\.png$/, ".procedural.png"));
    writeFileSync(bgPath, quad);
    console.log(`[seamless-quad] ✅ ${id} 皮肤已贴合（整图切块，零缝）。`);
  }
  console.log(`[seamless-quad] 完成。整张出图切 4 块 → 相邻边逐像素一致（零缝）；碰撞仍来自布局（不会穿墙）。刷新客户端即见。`);
  console.log(`[seamless-quad] 起服：WORLD_DIR=${outDir} npm run dev:server`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
