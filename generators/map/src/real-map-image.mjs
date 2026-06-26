// generators/map/src/real-map-image.mjs
// 真实地图出图（env 门控，仅显式运行）：用火山引擎 Seedream 生成一张俯视 2D 游戏地图背景。
// 离线/无 key 时不触发（CI 永不调用）。提示词为俯视像素游戏地图量身设计。
//
// 用法：
//   node generators/map/src/real-map-image.mjs "汴京夜市，宋代市井" [输出文件.png] [16:9]
// 需 .env 提供 IMAGE_GEN_PROVIDER=volcengine-ark / IMAGE_GEN_API_KEY / IMAGE_GEN_BASE_URL / IMAGE_GEN_MODEL。

import dotenv from "dotenv";
import { writeFileSync, mkdirSync } from "fs";
import { join, dirname, resolve } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../../..");
// 必须在 import 出图客户端**之前**加载 .env：该客户端在模块加载时读取 IMAGE_GEN_* 常量。
dotenv.config({ path: join(ROOT, ".env") });

/**
 * 俯视像素游戏地图提示词（为 WorldX 的 2D 俯视瓦片世界量身设计）。
 * 强调：俯视视角、像素美术、清晰可走的道路网、铺满整图、无文字/UI/人物/水印。
 */
export function buildMapPrompt(description) {
  const scene = String(description || "一座古风小城").trim();
  return [
    `俯视视角（bird's-eye top-down）的 2D 游戏地图背景，像素美术风格（pixel art / 16-bit）。`,
    `场景：${scene}。`,
    `布局像一张可游玩的游戏地图：清晰连贯的道路网络、规整的建筑屋顶、河流与桥梁、草地、广场与集市摊位，`,
    `区块分明、留出可供角色行走的街道与空地；整体俯瞰、构图均衡。`,
    `精致细腻的像素质感，柔和统一的自然光照，色彩协调，复古游戏地图氛围，细节丰富但不杂乱。`,
    `画面要铺满整张图（edge-to-edge，无黑边、无相框、无留白边框）。`,
    `严格不要出现：任何文字、字母、数字、UI、按钮、图标、指北针、人物角色、生物、水印、签名、logo。`,
  ].join("\n");
}

async function main() {
  const args = process.argv.slice(2);
  const description = args[0] || "汴京夜市，宋代市井，灯笼与酒肆，临河街巷";
  const aspectRatio = args[2] || "16:9";

  if (!process.env.IMAGE_GEN_API_KEY) {
    console.error(
      "[real-map-image] 未检测到 IMAGE_GEN_API_KEY —— 跳过真实出图（离线/CI 走程序化地图）。\n" +
        "  如需真实出图，请在仓库根 .env 配置 IMAGE_GEN_PROVIDER / IMAGE_GEN_API_KEY / IMAGE_GEN_BASE_URL / IMAGE_GEN_MODEL。",
    );
    process.exit(2);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const outDir = join(ROOT, "output", "real-maps");
  mkdirSync(outDir, { recursive: true });
  const outFile = args[1] ? resolve(ROOT, args[1]) : join(outDir, `map-${stamp}.png`);

  const prompt = buildMapPrompt(description);
  console.log(`[real-map-image] provider=${process.env.IMAGE_GEN_PROVIDER} model=${process.env.IMAGE_GEN_MODEL} aspect=${aspectRatio}`);
  console.log(`[real-map-image] 提示词：\n${prompt}\n`);
  console.log(`[real-map-image] 调用真实出图 API…（密钥不打印）`);

  // 动态 import：确保 .env 已加载后，出图客户端才读取 IMAGE_GEN_* 常量。
  const { generateImage } = await import("./models/gemini-flash-img.mjs");

  const t0 = Date.now();
  try {
    const buf = await generateImage(prompt, { aspectRatio, logStep: "real-map" });
    writeFileSync(outFile, buf);
    console.log(`[real-map-image] ✅ 成功：${(buf.length / 1024).toFixed(0)} KB，用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    console.log(`[real-map-image] 已保存：${outFile}`);
  } catch (e) {
    // 不泄漏 key；只报状态与简短错误。
    console.error(`[real-map-image] ❌ 真实出图失败：${e.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  void main();
}
