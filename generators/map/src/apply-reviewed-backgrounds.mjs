// generators/map/src/apply-reviewed-backgrounds.mjs
// WX-GEN-REQ-001~004 — 出图管线 CLI（env 门控、可降级、不进 CI）：
//   对一个世界的每张图：设计 art 指令(DeepSeek) → 套原版模板 → Seedream 出图 → Gemini 审查重出(≤3) → sharp 缩放贴合背景。
// 无 IMAGE_GEN_API_KEY / WX_OFFLINE=1 → 跳过、保留程序化背景。不泄漏 key / 原始响应。
//
// 用法：node generators/map/src/apply-reviewed-backgrounds.mjs <worldDir> [onlyMapId]

import dotenv from "dotenv";
import { readFileSync, existsSync } from "fs";
import { join, dirname, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { arkSizeForWorld, applyBackgroundSkin, imageGenAvailable, skinSkipReason } from "./skin-pipeline.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../../..");
dotenv.config({ path: join(ROOT, ".env") });

async function main() {
  const worldDirArg = process.argv[2];
  const onlyMapId = process.argv[3] ? process.argv[3].trim() || null : null;
  if (!worldDirArg) {
    console.error("用法：node generators/map/src/apply-reviewed-backgrounds.mjs <worldDir> [onlyMapId]");
    process.exit(1);
  }
  const worldDir = resolve(ROOT, worldDirArg);
  const worldJsonPath = existsSync(join(worldDir, "config", "world.json"))
    ? join(worldDir, "config", "world.json")
    : join(worldDir, "world.json");
  const world = JSON.parse(readFileSync(worldJsonPath, "utf-8"));
  const maps = Array.isArray(world.maps) ? world.maps : [];
  if (maps.length === 0) {
    console.error("[reviewed-bg] 世界无 maps[]（单图旧世界暂不支持本脚本）。");
    process.exit(1);
  }

  if (!imageGenAvailable()) {
    console.error(`[reviewed-bg] ${skinSkipReason()} —— 跳过（程序化背景保留）。`);
    process.exit(2);
  }

  // 真实 provider（动态 import，确保 .env 已加载）。
  const { generateImage } = await import("./models/gemini-flash-img.mjs");
  const { reviewMapImage } = await import("./map-review.mjs");

  for (const map of maps) {
    if (onlyMapId && map.id !== onlyMapId) continue;
    const W = map.worldSize?.width;
    const H = map.worldSize?.height;
    if (!W || !H) {
      console.warn(`[reviewed-bg] 跳过 ${map.id}：缺 worldSize。`);
      continue;
    }
    const { size } = arkSizeForWorld(W, H);
    process.env.IMAGE_GEN_SIZE = size; // 让 Seedream 用同比例达标尺寸。
    const mapDir = join(worldDir, dirname(map.assets?.background || `map/${map.id}/06-background.png`));

    console.log(`\n[reviewed-bg] ${map.id}：worldSize=${W}x${H} → Seedream ${size}（出图→审查重出≤3→贴合）`);
    const t0 = Date.now();
    try {
      const result = await applyBackgroundSkin({
        mapDir,
        world,
        map,
        worldSize: { width: W, height: H },
        genImage: (prompt) => generateImage(prompt, { aspectRatio: "custom", logStep: `reviewed-bg-${map.id}` }),
        reviewImage: (buf) => reviewMapImage(buf, {}),
      });
      console.log(
        `[reviewed-bg] ✅ ${map.id} 背景已贴合（出图 ${result.attempts} 次，${result.accepted ? "审查通过" : "降级接受"}，用时 ${((Date.now() - t0) / 1000).toFixed(1)}s）`,
      );
    } catch (e) {
      // 不泄漏 key / 原始响应；保留程序化背景。
      console.error(`[reviewed-bg] ❌ ${map.id} 失败：${e.message}（保留程序化背景）`);
    }
  }
  console.log("\n[reviewed-bg] 完成。");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
