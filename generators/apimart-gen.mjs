// 用 apimart (gpt-image-2, 异步) 生成「中枢右侧·藕香榭」东侧格。
// 走 img2img(参考=中枢图) + 生成后硬恢复左侧重叠带 → 与中枢无缝;再拼 center+east。
// 用 curl 走本机代理(node fetch 在本环境会 IPv6 超时);env: APIMART_BASE_URL/MODEL/API_KEY。
//   node generators/apimart-gen.mjs [centerImg] [outDir]
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { spawnSync } from "child_process";
const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, "../.env") });
const { readFileSync, writeFileSync, mkdirSync, existsSync } = await import("fs");
const sharp = (await import("sharp")).default;

const BASE = (process.env.APIMART_BASE_URL || "https://api.apimart.ai/v1").replace(/\/+$/, "");
const MODEL = process.env.APIMART_MODEL || "gpt-image-2";
const KEY = process.env.APIMART_API_KEY || "";
if (!KEY) { console.error("✗ 未设置 APIMART_API_KEY"); process.exit(1); }

const centerPath = process.argv[2] || "C:\\Users\\yiyin\\Downloads\\ChatGPT Image 2026年7月1日 17_34_16.png";
const OUT = process.argv[3] || "output/apimart-test";
mkdirSync(OUT, { recursive: true });
const OVERLAP = 0.15, SIZE = "1:1", RESOLUTION = "2k", QUALITY = "medium";

const sleepSync = (ms) => spawnSync(process.execPath, ["-e", `setTimeout(()=>{}, ${ms})`]); // 阻塞退避(重试用)
// curl 封装(走本机代理;-sS 安静但报错)。POST 用 --data @file 承载大 base64。带瞬时错误重试。
function curlJson(method, url, bodyObj) {
  const args = ["-sS", "--retry", "2", "-m", "300", "-X", method, url, "-H", `Authorization: Bearer ${KEY}`, "-H", "Content-Type: application/json"];
  if (bodyObj) { const tmp = join(OUT, "_payload.json"); writeFileSync(tmp, JSON.stringify(bodyObj)); args.push("--data", `@${tmp}`); }
  let last = "";
  for (let a = 1; a <= 4; a++) {
    const r = spawnSync("curl", args, { encoding: "utf8", maxBuffer: 1 << 28 });
    if (r.status === 0) { try { return JSON.parse(r.stdout); } catch { last = `非 JSON: ${(r.stdout || "").slice(0, 200)}`; } }
    else last = r.stderr || String(r.status);
    if (a < 4) sleepSync(3000);
  }
  throw new Error(`curl 失败(4 次): ${last}`);
}
function curlDownload(url, outFile) {
  for (let a = 1; a <= 4; a++) {
    const r = spawnSync("curl", ["-sS", "--retry", "3", "-m", "180", "-o", outFile, url], { encoding: "utf8" });
    if (r.status === 0) return;
    if (a < 4) sleepSync(3000);
  }
  throw new Error("下载失败(4 次)");
}
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const RESUME_TASK = (process.argv.find((a) => a.startsWith("--task=")) || "").slice("--task=".length);

const centerBuf = await sharp(readFileSync(centerPath)).png().toBuffer();
const meta = await sharp(centerBuf).metadata();
const W = meta.width, H = meta.height;
const centerDataUri = `data:image/png;base64,${centerBuf.toString("base64")}`;
console.log(`[apimart] 中枢 ${W}×${H}；${MODEL} @ ${BASE}  size=${SIZE} res=${RESOLUTION} q=${QUALITY}`);

const prompt = [
  "参考图是《红楼梦》大观园的中枢主院(正俯视像素地图)。请生成紧邻它【正东侧】相邻的一块方形地图。",
  "【最高优先级·不可违反·去屋顶】每栋建筑都必须完全去屋顶、作俯视剖面:从正上方直接看到室内地面/家具/墙体轮廓,绝不画完整屋顶/瓦坡/屋脊/茅草——这不是史黛露谷式(外观有顶、进入才见内部)的画法;即使佛庵、农舍也一律切顶,与参考图中枢完全一致。",
  "【接边无缝】输出图的左边缘必须与参考图的右边缘自然接续:院墙、石板路、水渠、树木在左边界对齐延续,不得错位/留白/突变。",
  "【严禁重复·最重要】参考图右缘附近有竖向的林荫夹道与院墙——你的输出在接边后必须【立即过渡到全新的水景园林内容】,绝对不要在接缝右侧再画一条与参考图相同或平行的竖向林荫夹道,不要重复院墙,不要镜像/复制参考图的边缘结构;越往右越应是开阔的荷塘水景,而非重复的规整院落。",
  "【视角/风格】完全正俯视(90度正交投影);沿用参考图的像素画风、色板、像素颗粒、描边与光照。",
  "【内容】此为『藕香榭』——大观园临水的水阁菱榭:大片荷塘碧水、竹桥暗接、临水亭榭(朱漆廊柱、切顶露内饰)、阑干曲折入水、湖石假山、桃花翠柳。",
  "【硬约束】画面铺满整块、不留白;不得出现人物/动物/文字/数字/UI/水印。整体氛围:红楼梦·大观园古典园林。",
].join(" ");

// 1) 提交任务(img2img:参考=中枢图);或 --task=<id> 复用已提交任务(不重复扣费)
let taskId;
if (RESUME_TASK) {
  taskId = RESUME_TASK;
  console.log(`[apimart] 复用已提交任务 task_id=${taskId}`);
} else {
  console.log("[apimart] 提交任务…");
  const submit = curlJson("POST", `${BASE}/images/generations`, { model: MODEL, prompt, n: 1, size: SIZE, resolution: RESOLUTION, quality: QUALITY, image_urls: [centerDataUri] });
  taskId = submit?.data?.[0]?.task_id;
  if (!taskId) { console.error("✗ 未拿到 task_id:", JSON.stringify(submit).slice(0, 400)); process.exit(1); }
  console.log(`[apimart] task_id=${taskId} 轮询中…`);
}

// 2) 轮询
let url = null;
for (let i = 0; i < 120; i++) {
  await sleep(5000);
  const q = curlJson("GET", `${BASE}/tasks/${taskId}`);
  const d = q?.data || {};
  const st = d.status;
  process.stdout.write(`\r[apimart] ${st || "?"} ${d.progress ?? ""}%   `);
  if (st === "completed") { url = d?.result?.images?.[0]?.url?.[0]; break; }
  if (st === "failed") { console.error("\n✗ 任务失败:", JSON.stringify(d.error || d).slice(0, 400)); process.exit(1); }
}
console.log("");
if (!url) { console.error("✗ 轮询超时,未完成"); process.exit(1); }

// 3) 下载 + 后处理(resize 到 unit → 硬恢复左侧重叠带 → 拼接)
const rawFile = join(OUT, "_east_raw.png");
curlDownload(url, rawFile);
let east = await sharp(readFileSync(rawFile)).resize(W, H, { fit: "fill" }).png().toBuffer();
const ow = Math.round(OVERLAP * W);
const rightStrip = await sharp(centerBuf).extract({ left: W - ow, top: 0, width: ow, height: H }).png().toBuffer();
east = await sharp(east).composite([{ input: rightStrip, left: 0, top: 0 }]).png().toBuffer(); // 硬恢复:东格左 15% = 中枢右 15%
await sharp(east).png().toFile(join(OUT, "east.png"));

const stitchW = W + (W - ow);
await sharp({ create: { width: stitchW, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite([{ input: centerBuf, left: 0, top: 0 }, { input: east, left: W - ow, top: 0 }])
  .png().toFile(join(OUT, "stitched-right.png"));
console.log(`[apimart] ✓ 完成 -> ${OUT}/east.png & stitched-right.png (${stitchW}×${H})  cost 见任务`);
