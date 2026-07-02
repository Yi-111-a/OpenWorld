// 全 9 格碰撞:每格 gpt-image 绿/红重绘 → 下采样 → 拼成大可走网格(重叠取可走优先)→
// 全局连通性修复(整府连通、每栋可达)→ 叠回拼接图 + 切回每格 05-walkable-grid.json。
// env APIMART_*;curl 走本机代理;异步 submit→poll→download。
//   node generators/walkgrid-all9.mjs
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

const SRC = "output/daguanyuan-9-apimart-v2";
const OUT = "output/daguanyuan-9-walk";
mkdirSync(join(OUT, "tiles"), { recursive: true });
const centerPath = "C:\\Users\\yiyin\\Downloads\\ChatGPT Image 2026年7月1日 17_34_16.png";
const GU = 64, OVERLAP = 0.15, STEP = 1 - OVERLAP;
const CELLS = { C: { x: 0, y: 0 }, E: { x: STEP, y: 0 }, W: { x: -STEP, y: 0 }, N: { x: 0, y: -STEP }, S: { x: 0, y: STEP }, NW: { x: -STEP, y: -STEP }, NE: { x: STEP, y: -STEP }, SW: { x: -STEP, y: STEP }, SE: { x: STEP, y: STEP } };
const FILE = { C: null, E: "E_藕香榭.png", W: "W_秋爽斋.png", N: "N_栊翠庵.png", S: "S_稻香村.png", NW: "NW_潇湘馆.png", NE: "NE_蘅芜苑.png", SW: "SW_怡红院.png", SE: "SE_凤姐院.png" };

const sleepSync = (ms) => spawnSync(process.execPath, ["-e", `setTimeout(()=>{}, ${ms})`]);
function curlJson(m, u, b) { const a = ["-sS", "--retry", "3", "--retry-all-errors", "-m", "240", "-H", "Connection: close", "-X", m, u, "-H", `Authorization: Bearer ${KEY}`, "-H", "Content-Type: application/json"]; if (b) { const t = join(OUT, "_req.json"); writeFileSync(t, JSON.stringify(b)); a.push("--data", `@${t}`); } let last = ""; for (let k = 1; k <= 5; k++) { const r = spawnSync("curl", a, { encoding: "utf8", maxBuffer: 1 << 28 }); if (r.status === 0 && r.stdout) { try { return JSON.parse(r.stdout); } catch { last = r.stdout.slice(0, 160); } } else last = r.stderr || String(r.status); if (k < 5) sleepSync(4000); } throw new Error("curl:" + last); }
function curlDownload(u, o) { for (let k = 1; k <= 5; k++) { const r = spawnSync("curl", ["-sS", "--retry", "3", "--retry-all-errors", "-m", "180", "-o", o, u], { encoding: "utf8" }); if (r.status === 0) return; if (k < 5) sleepSync(4000); } throw new Error("下载失败"); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PROMPT = "把这张正俯视的中式庭院像素地图重绘成【纯绿/纯红二值分区蒙版图】,尺寸与各元素位置严格不变、只换颜色。玩家能站立行走处一律纯绿(#00FF00):道路、院内空地、室内地板、桥面、墙体入口缺口。不能通行处一律纯红(#FF0000):所有墙体、水面、树木灌木花丛、假山石、家具、屋顶。严格保持每个元素位置与形状(相当于套一层分区蒙版),只输出纯绿纯红两色,不保留原纹理、不要文字/渐变/阴影。";

async function repaintTileGrid(key, tileBuf, W, H) {
  const submit = curlJson("POST", `${BASE}/images/generations`, { model: MODEL, prompt: PROMPT, n: 1, size: "1:1", resolution: "2k", quality: "medium", image_urls: [`data:image/png;base64,${tileBuf.toString("base64")}`] });
  const id = submit?.data?.[0]?.task_id; if (!id) throw new Error("无 task_id");
  let url = null;
  for (let i = 0; i < 120; i++) { await sleep(5000); const q = curlJson("GET", `${BASE}/tasks/${id}`); const d = q?.data || {}; if (d.status === "completed") { url = d?.result?.images?.[0]?.url?.[0]; break; } if (d.status === "failed") throw new Error("任务失败"); }
  if (!url) throw new Error("轮询超时");
  const rp = join(OUT, `_${key}_repaint.png`); curlDownload(url, rp);
  const { data, info } = await sharp(readFileSync(rp)).resize(W, H, { fit: "fill" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const ch = info.channels, grn = new Int32Array(GU * GU), cnt = new Int32Array(GU * GU);
  for (let y = 0; y < H; y++) { const gy = Math.min(GU - 1, (y * GU / H) | 0); for (let x = 0; x < W; x++) { const i = (y * W + x) * ch; const gi = gy * GU + Math.min(GU - 1, (x * GU / W) | 0); cnt[gi]++; if (data[i + 1] > data[i] && data[i + 1] > 90) grn[gi]++; } }
  const g = []; for (let gy = 0; gy < GU; gy++) { const r = []; for (let gx = 0; gx < GU; gx++) { const gi = gy * GU + gx; r.push(grn[gi] / (cnt[gi] || 1) >= 0.45 ? 0 : 1); } g.push(r); }
  return g;
}

// 载入 tiles
const centerBuf = await sharp(readFileSync(centerPath)).png().toBuffer();
const { width: W, height: H } = await sharp(centerBuf).metadata();
const tiles = { C: centerBuf };
for (const [k, f] of Object.entries(FILE)) if (f) tiles[k] = await sharp(readFileSync(join(SRC, "tiles", f))).resize(W, H, { fit: "fill" }).png().toBuffer();

// 逐格重绘 → 64×64 grid
const perTile = {};
for (const key of Object.keys(CELLS)) {
  console.log(`[walk9] ${key} 重绘…`);
  try { perTile[key] = await repaintTileGrid(key, tiles[key], W, H); console.log(`   ✓ ${key}`); }
  catch (e) { console.log(`   ✗ ${key} 失败(暂全判可走): ${e.message}`); perTile[key] = Array.from({ length: GU }, () => new Array(GU).fill(0)); }
}

// 拼大网格(重叠取可走优先=0)
const xs = Object.values(CELLS).map((c) => c.x), ys = Object.values(CELLS).map((c) => c.y);
const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs) + 1, maxY = Math.max(...ys) + 1;
const BW = Math.round((maxX - minX) * GU), BH = Math.round((maxY - minY) * GU);
const big = Array.from({ length: BH }, () => new Array(BW).fill(1));
for (const [key, g] of Object.entries(perTile)) { const ox = Math.round((CELLS[key].x - minX) * GU), oy = Math.round((CELLS[key].y - minY) * GU); for (let y = 0; y < GU; y++) for (let x = 0; x < GU; x++) { const by = oy + y, bx = ox + x; if (by < 0 || bx < 0 || by >= BH || bx >= BW) continue; if (g[y][x] === 0) big[by][bx] = 0; } }

// 全局连通性修复
const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]]; const WK = (v) => v !== 1;
function comps() { const c = Array.from({ length: BH }, () => new Array(BW).fill(-1)); let n = 0; const sz = []; for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) { if (!WK(big[y][x]) || c[y][x] !== -1) continue; const id = n++; let s = 0; const q = [[x, y]]; c[y][x] = id; while (q.length) { const [cx, cy] = q.pop(); s++; for (const [dx, dy] of N4) { const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= BW || ny >= BH) continue; if (WK(big[ny][nx]) && c[ny][nx] === -1) { c[ny][nx] = id; q.push([nx, ny]); } } } sz.push(s); } return { c, sz, n }; }
const before = comps().n; let carved = 0;
for (let guard = 0; guard < 400; guard++) { const { c, sz, n } = comps(); if (n <= 1) break; let main = 0; for (let i = 1; i < sz.length; i++) if (sz[i] > sz[main]) main = i; let seed = null; for (let y = 0; y < BH && !seed; y++) for (let x = 0; x < BW; x++) { if (c[y][x] >= 0 && c[y][x] !== main) { seed = [x, y]; break; } } if (!seed) break; const prev = new Map(); const key = (x, y) => y * BW + x; prev.set(key(seed[0], seed[1]), -1); const q = [seed]; let qi = 0, tgt = null; while (qi < q.length) { const [x, y] = q[qi++]; if (c[y][x] === main) { tgt = [x, y]; break; } for (const [dx, dy] of N4) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= BW || ny >= BH) continue; const k = key(nx, ny); if (prev.has(k)) continue; prev.set(k, key(x, y)); q.push([nx, ny]); } } if (!tgt) break; let ck = key(tgt[0], tgt[1]); while (ck !== -1 && ck !== undefined) { const x = ck % BW, y = (ck - x) / BW; if (big[y][x] === 1) { big[y][x] = 2; carved++; } ck = prev.get(ck); } }
const after = comps().n; const walk = big.flat().filter((v) => v !== 1).length;
console.log(`[walk9] 大网格 ${BW}×${BH} 可走 ${walk}/${BW * BH} (${(walk / (BW * BH) * 100) | 0}%)  连通块 ${before}→${after}  凿开 ${carved} 格`);

// 切回每格 05-walkable-grid.json(取大网格对应 64×64 切片)
for (const key of Object.keys(CELLS)) { const ox = Math.round((CELLS[key].x - minX) * GU), oy = Math.round((CELLS[key].y - minY) * GU); const g = []; for (let y = 0; y < GU; y++) { const r = []; for (let x = 0; x < GU; x++) { const v = big[oy + y]?.[ox + x]; r.push(v === 1 ? 1 : 0); } g.push(r); } mkdirSync(join(OUT, "tiles", key), { recursive: true }); writeFileSync(join(OUT, "tiles", key, "05-walkable-grid.json"), JSON.stringify({ gridWidth: GU, gridHeight: GU, tileSize: Math.round(W / GU), grid: g })); }
writeFileSync(join(OUT, "big-walkable-grid.json"), JSON.stringify({ gridWidth: BW, gridHeight: BH, grid: big.map((r) => r.map((v) => (v === 1 ? 1 : 0))) }));

// 叠回拼接大图(绿=可走,红=挡,黄=凿开入口)
const stitched = readFileSync(join(SRC, "stitched-9.png"));
const sm = await sharp(stitched).metadata();
const cellPx = Math.round(sm.width / BW), ovW = BW * cellPx, ovH = BH * cellPx;
const rgba = Buffer.alloc(ovW * ovH * 4);
for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) { const v = big[y][x]; for (let py = 0; py < cellPx; py++) for (let px = 0; px < cellPx; px++) { const k = ((y * cellPx + py) * ovW + (x * cellPx + px)) * 4; if (v === 1) { rgba[k] = 220; rgba[k + 1] = 30; rgba[k + 2] = 40; rgba[k + 3] = 90; } else if (v === 2) { rgba[k] = 255; rgba[k + 1] = 230; rgba[k + 2] = 0; rgba[k + 3] = 150; } else { rgba[k] = 40; rgba[k + 1] = 200; rgba[k + 2] = 40; rgba[k + 3] = 50; } } }
const ov = await sharp(rgba, { raw: { width: ovW, height: ovH, channels: 4 } }).resize(sm.width, sm.height, { kernel: "nearest" }).png().toBuffer();
await sharp(stitched).composite([{ input: ov, left: 0, top: 0 }]).png().toFile(join(OUT, "_walk_overlay_stitched.png"));
console.log(`[walk9] ✓ -> ${OUT}/  (per-tile grids + big-walkable-grid.json + _walk_overlay_stitched.png)`);
