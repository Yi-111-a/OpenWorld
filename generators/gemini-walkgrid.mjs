// 中枢试点:用 Gemini(图理解)对一张 tile 反推 32×32 粗可走网格,叠回图上看准不准。
// env: GEMINI_BASE_URL / GEMINI_MODEL / GEMINI_API_KEY(不提交)。curl 走本机代理。
//   node generators/gemini-walkgrid.mjs [tileImg] [outDir] [gridN]
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { spawnSync } from "child_process";
const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, "../.env") });
const { readFileSync, writeFileSync, mkdirSync } = await import("fs");
const sharp = (await import("sharp")).default;

const BASE = process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/interactions";
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash";
const KEY = process.env.GEMINI_API_KEY || "";
if (!KEY) { console.error("✗ 无 GEMINI_API_KEY"); process.exit(1); }

const tilePath = process.argv[2] || "C:\\Users\\yiyin\\Downloads\\ChatGPT Image 2026年7月1日 17_34_16.png";
const OUT = process.argv[3] || "output/walkgrid-pilot";
const N = Number(process.argv[4] || 32);
mkdirSync(OUT, { recursive: true });

const tileBuf = await sharp(readFileSync(tilePath)).png().toBuffer();
const { width: W, height: H } = await sharp(tileBuf).metadata();
// 喂模型的图:1024²(网格越细越需要细节,640 看不清细墙)
const small = await sharp(tileBuf).resize(1024, 1024, { fit: "fill" }).png().toBuffer();

const PROMPT = `这是一张正俯视的中式庭院像素地图。请把整张图均匀划分成 ${N} 行 × ${N} 列的网格,判断每一格【玩家能否站立行走】。
可行走记 0:铺装地面/道路/院内空地/室内地板/桥面/门洞。
阻挡记 1:墙体、水面/池塘、假山石、树木灌木花丛、家具陈设、屋顶结构。
严格只输出 ${N} 行,每行恰好 ${N} 个字符(只有 0 或 1),不要行号、不要空格、不要任何解释或代码块标记。`;

// Gemini Interactions 请求(按 memory 的形状:input=[text, image])
const body = { model: MODEL, input: [{ type: "text", text: PROMPT }, { type: "image", data: small.toString("base64"), mime_type: "image/png" }] };
const payloadFile = join(OUT, "_req.json");
writeFileSync(payloadFile, JSON.stringify(body));

console.log(`[gemini] ${MODEL} 反推 ${N}×${N} 可走网格…`);
const sleepSync = (ms) => spawnSync(process.execPath, ["-e", `setTimeout(()=>{}, ${ms})`]);
let rawText = "";
for (let a = 1; a <= 5; a++) {
  const r = spawnSync("curl", ["-sS", "--retry", "3", "--retry-all-errors", "-m", "240", "-X", "POST", BASE, "-H", `x-goog-api-key: ${KEY}`, "-H", "Content-Type: application/json", "-H", "Connection: close", "--data", `@${payloadFile}`], { encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status === 0 && r.stdout && r.stdout.includes("\"status\"")) { rawText = r.stdout; break; }
  console.log(`   ↻ 重试(${a}/5): ${(r.stderr || "empty").slice(0, 80)}`);
  if (a < 5) sleepSync(4000);
}
if (!rawText) { console.error("✗ curl 5 次均失败"); process.exit(1); }
writeFileSync(join(OUT, "_resp.json"), rawText);

// 从响应里提取模型文本(尽量通用地找 text 字段;失败则用整段)
let modelText = rawText;
try {
  const j = JSON.parse(rawText);
  const cands = [
    j?.output?.map?.((o) => o?.content?.map?.((c) => c?.text).join("")).join("\n"),
    j?.candidates?.[0]?.content?.parts?.map?.((p) => p?.text).join(""),
    j?.output_text, j?.text,
    JSON.stringify(j),
  ].filter(Boolean);
  modelText = cands[0] || rawText;
} catch { /* 非 JSON,用原文 */ }

// 抓出连续的 0/1 行(长度接近 N)
const lines = modelText.split(/\r?\n/).map((l) => l.replace(/[^01]/g, "")).filter((l) => l.length >= Math.floor(N * 0.6));
console.log(`[gemini] 解析到 ${lines.length} 行(期望 ${N})`);
if (lines.length < Math.floor(N * 0.5)) {
  console.error("✗ 没解析到网格。响应前 800 字:\n" + rawText.slice(0, 800));
  process.exit(1);
}
// 规整成 N×N(不足补 1=阻挡,多余截断)
const grid = [];
for (let gy = 0; gy < N; gy++) {
  const src = (lines[gy] || "").padEnd(N, "1").slice(0, N);
  grid.push(src.split("").map((c) => (c === "0" ? 0 : 1)));
}
const walkable = grid.flat().filter((v) => v === 0).length;
console.log(`[gemini] 可走格 ${walkable}/${N * N} (${((walkable / (N * N)) * 100) | 0}%)`);

// 存 walkable-grid.json(0=可走)
writeFileSync(join(OUT, "05-walkable-grid.json"), JSON.stringify({ gridWidth: N, gridHeight: N, tileSize: Math.round(W / N), grid }));

// 叠加可视化:可走=绿20%,阻挡=红35%,放大到原图尺寸盖在 tile 上
const cell = 16; const ovW = N * cell;
const rgba = Buffer.alloc(ovW * ovW * 4);
for (let gy = 0; gy < N; gy++) for (let gx = 0; gx < N; gx++) {
  const blocked = grid[gy][gx] === 1;
  for (let py = 0; py < cell; py++) for (let px = 0; px < cell; px++) {
    const i = ((gy * cell + py) * ovW + (gx * cell + px)) * 4;
    rgba[i] = blocked ? 220 : 40; rgba[i + 1] = blocked ? 30 : 200; rgba[i + 2] = 40;
    rgba[i + 3] = blocked ? 90 : 55;
  }
}
const overlaySmall = await sharp(rgba, { raw: { width: ovW, height: ovW, channels: 4 } }).png().toBuffer();
const overlay = await sharp(overlaySmall).resize(W, H, { kernel: "nearest" }).png().toBuffer();
await sharp(tileBuf).composite([{ input: overlay, left: 0, top: 0 }]).png().toFile(join(OUT, "_walk_overlay.png"));
console.log(`[gemini] ✓ -> ${OUT}/_walk_overlay.png & 05-walkable-grid.json`);
