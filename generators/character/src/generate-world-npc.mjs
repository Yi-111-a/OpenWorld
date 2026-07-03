// 为已存在世界的 NPC 生成行走精灵图,直接落到 <worldDir>/characters/<npcId>/。
//
// 复用原版人物管线的提示词模板 + 参考图 + 绿幕抠图 + metadata,出图通道二选一
// (外部 API 一律经系统 curl(child_process)——本机 node fetch 走 IPv6 会超时):
//   --provider apimart(默认): gpt-image-2 图生图,异步 submit→poll /tasks/{id}→download,
//                             镜像 generators/worldgen/structure-pipeline.mjs 写法
//   --provider ark:           火山 Seedream 图生图(/images/generations, image=data-url)
//
// Usage:
//   node src/generate-world-npc.mjs --id npc_1 --name 老周 --role 酒吧老板 \
//     --desc "赛博朋克酒保,深红围裙,机械左眼,寸头" \
//     --world-visual-context "赛博朋克近未来夜城" \
//     --world-dir "C:/.../output/worlds/structure-play" [--provider apimart|ark]

import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join, resolve } from "path";
import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { spawnSync } from "child_process";
import sharp from "sharp";
import { removeGreenBackground } from "./utils/chromakey.mjs";
import { buildMetadata } from "./utils/sprite-meta.mjs";
import { normalizeFootline } from "./utils/footline-normalize.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(PROJECT_ROOT, "../..");
dotenv.config({ path: resolve(REPO_ROOT, ".env") });

const ARK_BASE_URL = (process.env.IMAGE_GEN_BASE_URL || "").replace(/\/+$/, "");
const ARK_API_KEY = process.env.IMAGE_GEN_API_KEY || "";
const ARK_MODEL = process.env.IMAGE_GEN_MODEL || "";
const ARK_GEN_SIZE = process.env.CHAR_GEN_SIZE || "2048x2048"; // Seedream 5.0 要求总像素 ≥ 3.68M
const APIMART_BASE = (process.env.APIMART_BASE_URL || "https://api.apimart.ai/v1").replace(/\/+$/, "");
const APIMART_KEY = process.env.APIMART_API_KEY || "";
const APIMART_MODEL = process.env.CHAR_APIMART_MODEL || "gpt-image-2";
// 1020×1020 = 6×170 × 5×204,与客户端 Phaser 切帧网格逐像素重合(1024 会产生每列 0.67px 的系统性错位)
const FINAL_SIZE = 1020;

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, "");
    opts[key] = argv[i + 1];
  }
  return opts;
}

const sleepSync = (ms) => spawnSync(process.execPath, ["-e", `setTimeout(()=>{}, ${ms})`]);

function curlJson(method, url, body, key, outDir) {
  const args = [
    "-sS", "--retry", "2", "-m", "300", "-X", method, url,
    "-H", `Authorization: Bearer ${key}`,
    "-H", "Content-Type: application/json",
  ];
  if (body) {
    const tmp = join(outDir, "_payload.json");
    writeFileSync(tmp, JSON.stringify(body));
    args.push("--data", `@${tmp}`);
  }
  let last = "";
  for (let a = 1; a <= 4; a++) {
    const r = spawnSync("curl", args, { encoding: "utf8", maxBuffer: 1 << 28 });
    if (r.status === 0) {
      try { return JSON.parse(r.stdout); } catch { last = `非JSON: ${(r.stdout || "").slice(0, 200)}`; }
    } else last = r.stderr || String(r.status);
    if (a < 4) sleepSync(3000);
  }
  throw new Error(`curl 失败: ${last}`);
}

function curlDownload(url, outFile) {
  for (let a = 1; a <= 4; a++) {
    const r = spawnSync("curl", ["-sS", "--retry", "3", "-m", "180", "-o", outFile, url], { encoding: "utf8" });
    if (r.status === 0) return;
    if (a < 4) sleepSync(3000);
  }
  throw new Error("下载失败");
}

// 镜像 generators/map/src/models/gemini-flash-img.mjs 的 buildArkEditBody 约定
function arkEditImage(prompt, referenceBuffer, outDir) {
  const body = {
    model: ARK_MODEL,
    prompt,
    image: `data:image/png;base64,${referenceBuffer.toString("base64")}`,
    size: ARK_GEN_SIZE,
    response_format: "b64_json",
    watermark: false,
    n: 1,
  };
  const data = curlJson("POST", `${ARK_BASE_URL}/images/generations`, body, ARK_API_KEY, outDir);
  const item = Array.isArray(data?.data) ? data.data[0] : null;
  if (item?.b64_json) return Buffer.from(item.b64_json, "base64");
  if (item?.url) {
    const tmp = join(outDir, "_download.png");
    curlDownload(item.url, tmp);
    return readFileSync(tmp);
  }
  throw new Error(`ark 响应无图像: ${JSON.stringify(data).slice(0, 300)}`);
}

// apimart gpt-image-2 图生图:异步 submit → poll /tasks/{id} → download(镜像 structure-pipeline.mjs)
async function apimartEditImage(prompt, referenceBuffer, outDir) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const body = {
    model: APIMART_MODEL,
    prompt,
    n: 1,
    size: "1:1",
    resolution: "2k",
    quality: "high",
    image_urls: [`data:image/png;base64,${referenceBuffer.toString("base64")}`],
  };
  const submit = curlJson("POST", `${APIMART_BASE}/images/generations`, body, APIMART_KEY, outDir);
  const taskId = submit?.data?.[0]?.task_id;
  if (!taskId) throw new Error(`apimart 无 task_id: ${JSON.stringify(submit).slice(0, 300)}`);
  console.log(`  apimart task=${taskId},轮询中…`);
  let url = null;
  for (let i = 0; i < 120; i++) {
    await sleep(5000);
    const q = curlJson("GET", `${APIMART_BASE}/tasks/${taskId}`, null, APIMART_KEY, outDir);
    const d = q?.data || {};
    if (d.status === "completed") { url = d?.result?.images?.[0]?.url?.[0]; break; }
    if (d.status === "failed") throw new Error(`apimart 任务失败: ${JSON.stringify(d.error || d).slice(0, 300)}`);
  }
  if (!url) throw new Error("apimart 轮询超时");
  const tmp = join(outDir, "_download.png");
  curlDownload(url, tmp);
  return readFileSync(tmp);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { id, name, role, desc } = opts;
  const worldVisualContext = opts["world-visual-context"] || "";
  const worldDir = opts["world-dir"];
  const provider = (opts.provider || "apimart").toLowerCase();
  if (!id || !desc || !worldDir) {
    console.error("Usage: node src/generate-world-npc.mjs --id npc_1 --name X --role Y --desc 外观描述 --world-visual-context Z --world-dir <worldDir> [--provider apimart|ark]");
    process.exit(1);
  }
  if (provider === "apimart" && !APIMART_KEY) throw new Error("缺少 APIMART_API_KEY env");
  if (provider === "ark" && (!ARK_BASE_URL || !ARK_API_KEY || !ARK_MODEL)) throw new Error("缺少 IMAGE_GEN_* env(BASE_URL/API_KEY/MODEL)");

  const outputDir = join(resolve(worldDir), "characters", id);
  mkdirSync(outputDir, { recursive: true });

  console.log(`=== NPC 精灵生成: ${id} ${name || ""}(${role || ""}) ===`);
  console.log(provider === "apimart"
    ? `模型: ${APIMART_MODEL} @ ${APIMART_BASE}(异步) → 成品 ${FINAL_SIZE}×${FINAL_SIZE}`
    : `模型: ${ARK_MODEL} @ ${ARK_BASE_URL}, 出图 ${ARK_GEN_SIZE} → 成品 ${FINAL_SIZE}×${FINAL_SIZE}`);

  const referenceImg = readFileSync(join(PROJECT_ROOT, "reference-img.png"));
  const promptTemplate = readFileSync(join(PROJECT_ROOT, "prompts/generate-sprite.md"), "utf-8");
  const promptText = promptTemplate
    .replace(/\{\{characterRole\}\}/g, role || "未特别指定")
    .replace(/\{\{characterAppearance\}\}/g, desc)
    .replace(/\{\{worldVisualContext\}\}/g, worldVisualContext || "未提供")
    .replace(/\{\{ipSource\}\}/g, "无")
    .replace(/\{\{characterDescription\}\}/g, desc);

  let rawBuffer;
  if (opts["from-raw"] !== undefined) {
    // 复用已有原始图,只重做后处理(抠图/归一化),不调出图 API
    rawBuffer = readFileSync(join(outputDir, "spritesheet-raw.png"));
    console.log(`[1/4] 复用已有 spritesheet-raw.png (${(rawBuffer.length / 1024).toFixed(0)}KB)`);
  } else {
    console.log(`[1/4] ${provider === "apimart" ? APIMART_MODEL : "Seedream"} 图生图出精灵表…`);
    rawBuffer = provider === "apimart"
      ? await apimartEditImage(promptText, referenceImg, outputDir)
      : arkEditImage(promptText, referenceImg, outputDir);
    writeFileSync(join(outputDir, "spritesheet-raw.png"), rawBuffer);
    console.log(`[1/4] 原始图已存 (${(rawBuffer.length / 1024).toFixed(0)}KB)`);
  }

  console.log("[2/4] 绿幕抠图…");
  const transparent = await removeGreenBackground(rawBuffer);

  console.log(`[2/4] 缩放到 ${FINAL_SIZE}×${FINAL_SIZE}…`);
  const resized = await sharp(transparent)
    .resize(FINAL_SIZE, FINAL_SIZE, { fit: "fill" })
    .png()
    .toBuffer();

  // 脚底线归一化:消除模型自画网格的垂直漂移(站立帧悬空/脚底不齐/溢出格界)。
  // 检测失败(帧数/内容带对不上)时降级用未归一版本,不阻断出图。
  let finalBuffer;
  try {
    finalBuffer = await normalizeFootline(resized);
    console.log("[2/4] 脚底线归一化完成");
  } catch (e) {
    console.warn(`[2/4] 脚底线归一化失败,使用未归一版本: ${e.message}`);
    finalBuffer = resized;
  }
  const spritePath = join(outputDir, "spritesheet.png");
  writeFileSync(spritePath, finalBuffer);
  console.log(`[3/4] 透明精灵表已存: ${spritePath}`);

  const metadata = await buildMetadata(finalBuffer, { id, name: name || id, description: desc });
  writeFileSync(join(outputDir, "metadata.json"), JSON.stringify(metadata, null, 2));
  console.log(`[4/4] metadata.json 已存。完成: ${outputDir}`);
}

main().catch((err) => {
  console.error("生成失败:", err.message);
  process.exit(1);
});
