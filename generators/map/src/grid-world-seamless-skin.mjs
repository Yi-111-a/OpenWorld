// generators/map/src/grid-world-seamless-skin.mjs
// 九宫格【FrameRonin 式无缝上皮】（env 门控、不进 CI、可降级、不泄漏 key）。
//   node generators/map/src/grid-world-seamless-skin.mjs <design.json> <outDir>
// 流程：① 像素画风样板 → ② 按中心向外 BFS(gridSeamGenerationOrder) 逐块出图：
//   多图参考 = [样板, 本格结构草图, 已完成邻块的【重叠模板】(透明画布，仅邻块重叠像素)] →
//   ③ restoreProtectedPixels 在代码层把受保护(邻块)像素逐字节恢复 → 接缝硬保证 → ④ 拼图。
// 纯逻辑(顺序/重叠几何/像素恢复)已由 test/overlap-template.test.ts + test/protected-pixels.test.ts 覆盖；
// 本文件是真实出图编排，env 门控、可降级，不进 CI。
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, "../../../.env") });
const { readFileSync } = await import("fs");
const sharp = (await import("sharp")).default;
const { generateImage } = await import("./models/gemini-flash-img.mjs");
const { buildGridLayout, PALETTE } = await import("./grid-world.mjs");
const { resolveStyle, SKIN_LEGEND, pixelStylePhrase } = await import("./grid-style.mjs");
const { gridSeamGenerationOrder, tileRect, resolveOverlapFraction } = await import("./seam-core.mjs");
const { buildOverlapTemplate, restoreProtectedPixels } = await import("./overlap-template.mjs");

const MODEL = process.env.IMAGE_GEN_MODEL;
const BASE = (process.env.IMAGE_GEN_BASE_URL || "").replace(/\/+$/, "");
const KEY = process.env.IMAGE_GEN_API_KEY || "";
const OUTPX = Number(process.env.GRID_WORLD_TILE_PX || 2048); // 每块出图边长（Seedream 要求 ≥1920²；默认 2048²）

const design = JSON.parse(readFileSync(process.argv[2], "utf8"));
const OUT = process.argv[3];
const CELLPX = 8;
const L = buildGridLayout(design, { rich: true, seed: design.seed || 0 });
const big = L.gridW, W = big * CELLPX, blockPx = L.blk * CELLPX;
const STYLE = resolveStyle();
const stylePhrase = pixelStylePhrase(design.paletteHint);
const frac = resolveOverlapFraction(undefined);

// 干净结构草图缓冲。
const buf = Buffer.alloc(W * W * 4);
for (let y = 0; y < big; y++) for (let x = 0; x < big; x++) { const c = PALETTE[L.grid[y][x]] || [255, 0, 255]; for (let dy = 0; dy < CELLPX; dy++) for (let dx = 0; dx < CELLPX; dx++) { const i = ((y * CELLPX + dy) * W + (x * CELLPX + dx)) * 4; buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = 255; } }

async function arkMultiRef(prompt, images) {
  const body = { model: MODEL, prompt, image: images.map((b) => `data:image/png;base64,${Buffer.from(b).toString("base64")}`), size: `${OUTPX}x${OUTPX}`, response_format: "b64_json", watermark: false, n: 1 };
  const res = await fetch(`${BASE}/images/generations`, { method: "POST", headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 160)}`);
  const data = await res.json();
  const item = Array.isArray(data?.data) ? data.data[0] : null;
  if (item?.b64_json) return Buffer.from(item.b64_json, "base64");
  if (item?.url) { const r = await fetch(item.url); return Buffer.from(await r.arrayBuffer()); }
  throw new Error("no image in multiref response");
}

console.log(`[seamless] 像素画风样板…（${STYLE.id}，overlap ${(frac * 100) | 0}%）`);
const board = await generateImage(`${STYLE.renderMode} 像素材质参考表，正俯视平铺：草地/水/石板路/墙/室内地板/屋顶/柜台/床/炉/砧/货架/桌/摊位/木箱/花圃/地标石，统一像素尺寸与描边。另在一角画"尺寸校准小样"：一个正俯视像素玩家角色紧挨一扇门和一张床并排，门约一个角色宽、床约角色1.5~2倍占地，仅供尺寸参考、不代表地图中出现人物。${stylePhrase} 除校准小样外仅材质小样，无场景无文字。`, { aspectRatio: "1:1", logStep: "seamless-board" });
await sharp(board).png().toFile(`${OUT}/style-board.png`);

const dims = { tileW: OUTPX, tileH: OUTPX };
const generated = new Map(); // id -> 出图 Buffer（已恢复保护像素）
const cellByRC = new Map(L.cells.map((c) => [`${c.row},${c.col}`, c]));
const order = gridSeamGenerationOrder(L.n);
let okCount = 0;

for (const block of order) {
  const cell = cellByRC.get(`${block.row},${block.col}`);
  if (!cell) continue;
  // 本格结构草图（放大到出图尺寸）。
  const crop = await sharp(buf, { raw: { width: W, height: W, channels: 4 } }).extract({ left: block.col * blockPx, top: block.row * blockPx, width: blockPx, height: blockPx }).resize(OUTPX, OUTPX, { kernel: "nearest" }).png().toBuffer();
  // 已完成邻块 → 重叠模板。
  const neighbors = [];
  for (const nb of block.neighbors) {
    const nbImg = generated.get(nb.id);
    if (!nbImg) continue;
    neighbors.push({ dir: nb.dir, neighborEdgeSide: nb.neighborEdgeSide, image: nbImg, rect: { width: OUTPX, height: OUTPX } });
  }
  const cellDesc = `本格是「${cell.area || ""}」——${cell.summary || ""}`;
  const STRUCT = `严格保持本格结构草图中道路/水体/桥/建筑墙框/室内地板/门/家具/摊位/树木/地标的位置、形状与大小（结构草图尺寸为权威）；以一个玩家角色为基本单位：门约一个角色宽、家具按够一人用绘制(角色1~2倍占地、不占满房间)、房间紧凑可走留活动空地；建筑为醒目实用的有人居住房屋、切顶露内饰，绝非空旷巨型展示盒。配色含义：${SKIN_LEGEND}`;
  let out;
  try {
    let overlap = null, condCrop = crop;
    if (neighbors.length) {
      const { templateBuf, maskBuf } = await buildOverlapTemplate({ targetRect: tileRect(block.row, block.col, dims), neighbors, overlapFraction: frac, deps: { sharp } });
      overlap = { templateBuf, maskBuf };
      // 关键：把邻块重叠像素【不透明合成到结构草图上】作条件图（Seedream 把透明模板当作留白→出白块，故不直接喂透明图）。
      condCrop = await sharp(crop).composite([{ input: templateBuf }]).png().toBuffer();
    }
    const refs = [board, condCrop]; // 两张不透明参考（样板 + 含邻块边缘的结构草图）→ 满块出图
    const prompt = `参考图：①像素画风样板(仅参考画风)；②本格结构草图${overlap ? "(其边缘已叠加相邻地图的真实像素，必须从该边缘像素【无缝延续】、不得在边界留白)" : ""}。${STRUCT}。整图必须铺满本格、不得留白。${stylePhrase} ${cellDesc}。`;
    const genRaw = await arkMultiRef(prompt, refs);
    // 对齐目标尺寸（Seedream 可能返回不同分辨率）→ 保证重叠模板/mask 与生成图逐像素对位。
    const gen = await sharp(genRaw).resize(OUTPX, OUTPX, { fit: "fill" }).png().toBuffer();
    // 代码层硬恢复受保护(邻块)像素 → 接缝零误差（不靠模型自觉）。
    out = overlap ? await restoreProtectedPixels(gen, overlap.templateBuf, overlap.maskBuf, { deps: { sharp } }) : gen;
    okCount++;
  } catch (e) {
    console.log(`[seamless] (${block.row},${block.col}) ✗ ${e.message} → 降级用结构草图皮`);
    out = crop; // 降级：用确定性结构草图作皮，bundle 仍可玩
  }
  await sharp(out).png().toFile(`${OUT}/skin-${block.row}-${block.col}.png`);
  generated.set(block.id, await sharp(out).resize(OUTPX, OUTPX, { fit: "fill" }).png().toBuffer());
  console.log(`[seamless] (${block.row},${block.col}) ${cell.area || ""} ✓ (邻块参考 ${neighbors.length})`);
}

// 拼图
const layers = [];
for (const cell of L.cells) { const b = generated.get(`q_${cell.row}_${cell.col}`); if (!b) continue; layers.push({ input: b, left: cell.col * OUTPX, top: cell.row * OUTPX }); }
if (layers.length) await sharp({ create: { width: OUTPX * L.n, height: OUTPX * L.n, channels: 4, background: "#ffffff" } }).composite(layers).png().toFile(`${OUT}/skinned-stitched.png`);
console.log(`[seamless] 完成 ${okCount}/${L.cells.length} 块 -> ${OUT}`);
