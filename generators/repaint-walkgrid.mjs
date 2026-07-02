// 碰撞来源 = gpt-image 把地图重绘成绿(可走)/红(挡)二值图 → 下采样成网格 → 连通性修复(凿开口保证可达)。
// 通用、不挑配色。env: APIMART_*。curl 走本机代理,异步 submit→poll→download。
//   node generators/repaint-walkgrid.mjs [tileImg] [outDir] [gridN]
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { spawnSync } from "child_process";
const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, "../.env") });
const { readFileSync, writeFileSync, mkdirSync } = await import("fs");
const sharp = (await import("sharp")).default;

const BASE = (process.env.APIMART_BASE_URL || "https://api.apimart.ai/v1").replace(/\/+$/, "");
const MODEL = process.env.APIMART_MODEL || "gpt-image-2";
const KEY = process.env.APIMART_API_KEY || "";
if (!KEY) { console.error("✗ 无 APIMART_API_KEY"); process.exit(1); }
const tilePath = process.argv[2] || "C:\\Users\\yiyin\\Downloads\\ChatGPT Image 2026年7月1日 17_34_16.png";
const OUT = process.argv[3] || "output/repaint-walkgrid";
const N = Number(process.argv[4] || 64);
mkdirSync(OUT, { recursive: true });

const sleepSync = (ms) => spawnSync(process.execPath, ["-e", `setTimeout(()=>{}, ${ms})`]);
function curlJson(method, url, body) { const args = ["-sS", "--retry", "3", "--retry-all-errors", "-m", "240", "-H", "Connection: close", "-X", method, url, "-H", `Authorization: Bearer ${KEY}`, "-H", "Content-Type: application/json"]; if (body) { const t = join(OUT, "_req.json"); writeFileSync(t, JSON.stringify(body)); args.push("--data", `@${t}`); } let last = ""; for (let a = 1; a <= 5; a++) { const r = spawnSync("curl", args, { encoding: "utf8", maxBuffer: 1 << 28 }); if (r.status === 0 && r.stdout) { try { return JSON.parse(r.stdout); } catch { last = r.stdout.slice(0, 160); } } else last = r.stderr || String(r.status); if (a < 5) sleepSync(4000); } throw new Error("curl:" + last); }
function curlDownload(url, out) { for (let a = 1; a <= 5; a++) { const r = spawnSync("curl", ["-sS", "--retry", "3", "--retry-all-errors", "-m", "180", "-o", out, url], { encoding: "utf8" }); if (r.status === 0) return; if (a < 5) sleepSync(4000); } throw new Error("下载失败"); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tileBuf = await sharp(readFileSync(tilePath)).png().toBuffer();
const { width: W, height: H } = await sharp(tileBuf).metadata();

const PROMPT = [
  "把这张正俯视的中式庭院像素地图,重绘成一张【纯绿/纯红二值分区蒙版图】,尺寸与各元素位置严格不变、只换颜色。",
  "玩家能站立行走处一律涂纯绿(#00FF00):道路、院内空地、室内地板、桥面、以及墙体上的入口缺口。",
  "不能通行处一律涂纯红(#FF0000):所有墙体、水面/池塘、树木灌木花丛、假山石、家具陈设、屋顶。",
  "严格保持原图每个元素的位置与形状(相当于给原图套一层分区蒙版),只输出纯绿和纯红两色,不保留原纹理、不要文字/渐变/阴影。",
].join(" ");

console.log(`[repaint] 提交 gpt-image 绿/红重绘…`);
const submit = curlJson("POST", `${BASE}/images/generations`, { model: MODEL, prompt: PROMPT, n: 1, size: "1:1", resolution: "2k", quality: "medium", image_urls: [`data:image/png;base64,${tileBuf.toString("base64")}`] });
const taskId = submit?.data?.[0]?.task_id; if (!taskId) { console.error("无 task_id", JSON.stringify(submit).slice(0, 200)); process.exit(1); }
console.log("   task=" + taskId);
let url = null;
for (let i = 0; i < 120; i++) { await sleep(5000); const q = curlJson("GET", `${BASE}/tasks/${taskId}`); const d = q?.data || {}; if (d.status === "completed") { url = d?.result?.images?.[0]?.url?.[0]; break; } if (d.status === "failed") { console.error("失败", JSON.stringify(d.error || d).slice(0, 200)); process.exit(1); } }
if (!url) { console.error("轮询超时"); process.exit(1); }
curlDownload(url, join(OUT, "_repaint.png"));

// 下采样绿/红 → N×N 网格(绿=0 可走)
const { data, info } = await sharp(readFileSync(join(OUT, "_repaint.png"))).resize(W, H, { fit: "fill" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const ch = info.channels;
const grn = new Int32Array(N * N), cnt = new Int32Array(N * N);
for (let y = 0; y < H; y++) { const gy = Math.min(N - 1, (y * N / H) | 0); for (let x = 0; x < W; x++) { const i = (y * W + x) * ch; const gi = gy * N + Math.min(N - 1, (x * N / W) | 0); cnt[gi]++; if (data[i + 1] > data[i] && data[i + 1] > 90) grn[gi]++; } }
const grid = []; for (let gy = 0; gy < N; gy++) { const row = []; for (let gx = 0; gx < N; gx++) { const gi = gy * N + gx; row.push(grn[gi] / (cnt[gi] || 1) >= 0.45 ? 0 : 1); } grid.push(row); }

// —— 连通性修复:保留最大可走连通块,把其余孤立可走块碰穿接回(凿开口=建筑入口保证可达)——
const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const WALK = (v) => v !== 1; // 可走 = 0(原始)或 2(凿开的入口);仅 1 为阻挡
function components() { const comp = Array.from({ length: N }, () => new Array(N).fill(-1)); let c = 0; const sizes = []; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { if (!WALK(grid[y][x]) || comp[y][x] !== -1) continue; const id = c++; let sz = 0; const q = [[x, y]]; comp[y][x] = id; while (q.length) { const [cx, cy] = q.pop(); sz++; for (const [dx, dy] of N4) { const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue; if (WALK(grid[ny][nx]) && comp[ny][nx] === -1) { comp[ny][nx] = id; q.push([nx, ny]); } } } sizes.push(sz); } return { comp, sizes, count: c }; }
const before = components().count;
let carved = 0;
for (let guard = 0; guard < 200; guard++) {
  const { comp, sizes, count } = components();
  if (count <= 1) break;
  let main = 0; for (let i = 1; i < sizes.length; i++) if (sizes[i] > sizes[main]) main = i;
  // 找一个非主块的种子
  let seed = null; for (let y = 0; y < N && !seed; y++) for (let x = 0; x < N; x++) { if (comp[y][x] >= 0 && comp[y][x] !== main) { seed = [x, y]; break; } }
  if (!seed) break;
  // BFS 穿过任意格,直到碰到主块;记录 prev,再沿路凿成可走
  const prev = new Map(); const key = (x, y) => y * N + x; prev.set(key(seed[0], seed[1]), -1); const q = [seed]; let qi = 0, target = null;
  while (qi < q.length) { const [x, y] = q[qi++]; if (comp[y][x] === main) { target = [x, y]; break; } for (const [dx, dy] of N4) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue; const k = key(nx, ny); if (prev.has(k)) continue; prev.set(k, key(x, y)); q.push([nx, ny]); } }
  if (!target) break;
  let ck = key(target[0], target[1]);
  while (ck !== -1 && ck !== undefined) { const x = ck % N, y = (ck - x) / N; if (grid[y][x] === 1) { grid[y][x] = 2; carved++; } ck = prev.get(ck); } // 2=凿开的入口(仍可走)
}
const after = components().count;
const walk = grid.flat().filter((v) => v !== 1).length;
console.log(`[repaint] ${N}×${N} 可走 ${walk}/${N * N} (${(walk / (N * N) * 100) | 0}%)；连通块 ${before}→${after}，凿开 ${carved} 格`);

// 保存网格(0/2 都算可走→存 0;仅导出用 0/1)
writeFileSync(join(OUT, "05-walkable-grid.json"), JSON.stringify({ gridWidth: N, gridHeight: N, tileSize: Math.round(W / N), grid: grid.map((r) => r.map((v) => (v === 1 ? 1 : 0))) }));

// 叠加:可走=绿,挡=红,凿开的入口=黄
const cell = 12, ovW = N * cell, rgba = Buffer.alloc(ovW * ovW * 4);
for (let gy = 0; gy < N; gy++) for (let gx = 0; gx < N; gx++) { const v = grid[gy][gx]; for (let py = 0; py < cell; py++) for (let px = 0; px < cell; px++) { const k = ((gy * cell + py) * ovW + (gx * cell + px)) * 4; if (v === 1) { rgba[k] = 220; rgba[k + 1] = 30; rgba[k + 2] = 40; rgba[k + 3] = 95; } else if (v === 2) { rgba[k] = 255; rgba[k + 1] = 230; rgba[k + 2] = 0; rgba[k + 3] = 150; } else { rgba[k] = 40; rgba[k + 1] = 200; rgba[k + 2] = 40; rgba[k + 3] = 55; } } }
const ov = await sharp(rgba, { raw: { width: ovW, height: ovW, channels: 4 } }).resize(W, H, { kernel: "nearest" }).png().toBuffer();
await sharp(tileBuf).composite([{ input: ov, left: 0, top: 0 }]).png().toFile(join(OUT, "_walk_overlay.png"));
console.log(`[repaint] ✓ -> ${OUT}/_repaint.png(重绘) & _walk_overlay.png(网格,黄=自动凿开的入口) & 05-walkable-grid.json`);
