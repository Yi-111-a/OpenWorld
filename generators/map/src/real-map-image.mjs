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
import { loadPrompt } from "./utils/prompt-loader.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../../..");
// 必须在 import 出图客户端**之前**加载 .env：该客户端在模块加载时读取 IMAGE_GEN_* 常量。
dotenv.config({ path: join(ROOT, ".env") });

/**
 * 直接复用**原版 WorldX 的出图模板** `step1-map-generation.md`（含 17 条硬约束：
 * 严格正上方俯视、可进入建筑横切露室内家具、入口为墙体缺口、无人物无文字、路面不被遮挡、边界清晰、IP 忠实…）。
 * 这样既贴合原版质感，也避免我自加的"铺满整图/区块分明"等条款把场景框得过大。
 * @param {string} description 该图的 art 指令（画风+构图+配色一句话，作为 {{userPrompt}}）
 * @param {{ originalUserPrompt?:string, mapPlanSummary?:string, regionSummary?:string, elementSummary?:string }} [opts]
 */
export function buildMapPrompt(description, opts = {}) {
  const userPrompt = String(description || "一座古风小城").trim();
  return loadPrompt("step1-map-generation.md", {
    userPrompt,
    originalUserPrompt: opts.originalUserPrompt || "",
    // 默认：少量可进入建筑（横切露室内），其余为景观建筑——对齐原版"mostly_enterable"那张的观感。
    mapPlanSummary:
      opts.mapPlanSummary ||
      "- buildingMode: mostly_enterable\n- compositionNotes: 一条主街横贯画面，建筑与摊位沿两侧排布；少量临街店铺为可进入建筑（横切、可见室内家具）\n- worldFunctionSummary: 无\n- regionDesignNotes: 无",
    regionSummary: opts.regionSummary || "本地图不要求单独的功能区标注，重点表现整个场景的统一功能与风貌。",
    elementSummary: opts.elementSummary || "本地图没有独立的可交互元素。",
    additionalConstraints: "",
  });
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
