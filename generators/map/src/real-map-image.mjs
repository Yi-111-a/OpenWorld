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
 * 俯视游戏地图提示词 —— 遵循原版 WorldX 的硬约束（精美、不杂乱的关键）：
 * 严格【正上方俯视】(平面图，非等距/透视)；统一克制的画风；一条主街贯穿、两侧排布；
 * 路面不被遮挡、边界清晰；铺满整图；无人物/文字/水印。
 * @param {string} description 场景描述
 * @param {{ style?: string }} [opts] 画风（默认精致古风工笔/插画；可传"清新水彩""复古像素"等）
 */
export function buildMapPrompt(description, opts = {}) {
  const scene = String(description || "一座古风小城").trim();
  // 默认画风对齐原版 WorldX 示例：精致 2D RPG 游戏地图（有体积/光影/统一氛围），而非平面工笔/插画。
  const style =
    opts.style ||
    "精致细腻的 2D 角色扮演游戏地图美术（类似高品质 RPG Maker / 经典日式 RPG 的城镇地图）：瓦片质感、有体积与柔和光影、统一温暖的光照氛围、色彩协调而不杂乱";
  return [
    `请生成一张【游戏地图背景图】。场景：${scene}。`,
    `视角：必须是接近 90 度的【正上方俯视】（俯瞰平面图 / top-down flat lay）；严禁透视、等距(isometric)、侧视、斜俯视。`,
    `画风：${style}。整体干净统一、边界清晰可辨。`,
    `构图：一条主干道（街/路）横贯（或纵贯）画面，建筑与摊位整齐排布在道路两侧；功能区块分明，路面留出充足、连贯、可供角色行走的空地。`,
    `克制：不要堆砌、不要密密麻麻、不要花哨；树木/路灯/招牌等都要矮小，绝不可显著遮挡路面；不要强景深、强模糊、强透视或拼贴感。`,
    `画面铺满整张图（edge-to-edge，无黑边、无相框、无留白边）。`,
    `严禁出现：任何人物/角色/生物；任何文字、字母、数字；UI、按钮、图标、指北针、水印、签名、logo。`,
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
