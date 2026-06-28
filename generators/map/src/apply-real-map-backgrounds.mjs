// generators/map/src/apply-real-map-backgrounds.mjs
// Path A：把真实 AI 地图图当「视觉皮肤」铺进一个世界 —— 为每张图出图、缩放到该图世界尺寸、
// 覆盖 06-background.png（碰撞/可走仍来自既有 walkable grid，不变）。env 门控、无 key 即跳过。
//
// 用法：node generators/map/src/apply-real-map-backgrounds.mjs <worldDir> [onlyMapId]

import dotenv from "dotenv";
import sharp from "sharp";
import { readFileSync, writeFileSync, existsSync, copyFileSync } from "fs";
import { join, dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { buildMapPrompt } from "./real-map-image.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../../..");
dotenv.config({ path: join(ROOT, ".env") });

// 由目标世界尺寸算一个 ≥Seedream 下限(3,686,400px)、同比例、16 对齐的出图尺寸。
function arkSizeForWorld(W, H) {
  const MIN_PX = 3686400;
  const s = Math.max(1, Math.sqrt(MIN_PX / (W * H)));
  let aw = Math.ceil((W * s) / 16) * 16;
  let ah = Math.ceil((H * s) / 16) * 16;
  while (aw * ah < MIN_PX) {
    aw += 16;
    ah = Math.ceil((aw * H) / W / 16) * 16;
  }
  return { size: `${aw}x${ah}`, aw, ah };
}

// art 指令（{{userPrompt}}）：简短的"主题+本图+画风/配色"，不塞长叙事。
function directiveForMap(world, map, moodSuffix) {
  return (
    [world.worldName, map.name, map.mapDescription, moodSuffix]
      .map((s) => (s || "").trim())
      .filter(Boolean)
      .join("，") || "古风城镇"
  );
}

// 用法：node apply <worldDir> [onlyMapId|""] [moodSuffix]
//   moodSuffix 追加到每张图的场景，用来注入氛围/配色（如"夜晚市井夜市，深色夜景配暖黄灯笼灯火"）。
async function main() {
  const worldDirArg = process.argv[2];
  const onlyMapId = process.argv[3] ? process.argv[3].trim() || null : null;
  const moodSuffix = process.argv[4] || "";
  if (!worldDirArg) {
    console.error("用法：node generators/map/src/apply-real-map-backgrounds.mjs <worldDir> [onlyMapId]");
    process.exit(1);
  }
  const worldDir = resolve(ROOT, worldDirArg);
  const worldJsonPath = existsSync(join(worldDir, "config", "world.json"))
    ? join(worldDir, "config", "world.json")
    : join(worldDir, "world.json");
  const world = JSON.parse(readFileSync(worldJsonPath, "utf-8"));
  const maps = Array.isArray(world.maps) ? world.maps : [];
  if (maps.length === 0) {
    console.error("[apply-bg] 世界无 maps[]（单图旧世界暂不支持本脚本）。");
    process.exit(1);
  }

  if (!process.env.IMAGE_GEN_API_KEY) {
    console.error("[apply-bg] 未配置 IMAGE_GEN_API_KEY —— 跳过真实出图（保留程序化背景）。");
    process.exit(2);
  }

  const { generateImage } = await import("./models/gemini-flash-img.mjs");

  for (const map of maps) {
    if (onlyMapId && map.id !== onlyMapId) continue;
    const W = map.worldSize?.width;
    const H = map.worldSize?.height;
    const bgRel = map.assets?.background;
    if (!W || !H || !bgRel) {
      console.warn(`[apply-bg] 跳过 ${map.id}：缺 worldSize 或 background 路径。`);
      continue;
    }
    const bgPath = join(worldDir, bgRel);
    const { size } = arkSizeForWorld(W, H);
    const directive = directiveForMap(world, map, moodSuffix);
    // 用原版模板（含可进入建筑横切露室内等 17 条规则）；叙事放 originalUserPrompt（仅作 IP 参考）。
    const prompt = buildMapPrompt(directive, { originalUserPrompt: world.worldDescription || "" });

    console.log(`\n[apply-bg] ${map.id}：worldSize=${W}x${H} → Seedream ${size}`);
    console.log(`[apply-bg] art 指令：${directive}`);
    process.env.IMAGE_GEN_SIZE = size; // 让 resolveArkSize 用该尺寸（同比例、达标）。

    const t0 = Date.now();
    try {
      const raw = await generateImage(prompt, { aspectRatio: "custom", logStep: `real-bg-${map.id}` });
      // 备份程序化背景，再缩放 AI 图到精确世界尺寸覆盖（fit:fill，比例已同 → 不变形）。
      if (existsSync(bgPath) && !existsSync(bgPath.replace(/\.png$/, ".procedural.png"))) {
        copyFileSync(bgPath, bgPath.replace(/\.png$/, ".procedural.png"));
      }
      const resized = await sharp(raw).resize(W, H, { fit: "fill" }).png().toBuffer();
      writeFileSync(bgPath, resized);
      console.log(`[apply-bg] ✅ ${map.id} 背景已替换为 AI 图（${(resized.length / 1024).toFixed(0)} KB，用时 ${((Date.now() - t0) / 1000).toFixed(1)}s）`);
    } catch (e) {
      console.error(`[apply-bg] ❌ ${map.id} 出图失败：${e.message}（保留程序化背景）`);
    }
  }
  console.log("\n[apply-bg] 完成。");
}

void main();
