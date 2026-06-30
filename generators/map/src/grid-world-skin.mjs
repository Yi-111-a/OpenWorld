// generators/map/src/grid-world-skin.mjs  —— 九宫格管线 第 4 步：风格基调板 + 逐块 img2img 上皮（env 门控）
//   node generators/map/src/grid-world-skin.mjs <design.json> <outDir>
// 流程：① 先出一张【画风样板】统一全图风格 → ② 每块取结构草图裁剪，img2img 同时参考[样板+草图]
//        （Seedream 多图参考；不支持则退化为"样板派生的统一风格 prompt"单图）→ ③ 拼 3×3。
// 块间是可传送独立地图 → 各自上皮、不强求跨块像素无缝（连接靠传送口）。
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, "../../../.env") }); // generators/map/src → WorldX 根 .env
const { readFileSync } = await import("fs");
const sharp = (await import("sharp")).default;
const { editImage, generateImage } = await import("./models/gemini-flash-img.mjs");
const { buildGridLayout, PALETTE } = await import("./grid-world.mjs");
const { resolveStyle, SKIN_LEGEND, pixelStylePhrase } = await import("./grid-style.mjs");

const MODEL = process.env.IMAGE_GEN_MODEL;
const BASE = (process.env.IMAGE_GEN_BASE_URL || "").replace(/\/+$/, "");
const KEY = process.env.IMAGE_GEN_API_KEY || "";

const design = JSON.parse(readFileSync(process.argv[2], "utf8"));
const OUT = process.argv[3];
const CELLPX = 8;
const L = buildGridLayout(design, { rich: true, seed: design.seed || 0 }); // 富集：大建筑 + 切顶内饰 + 摊位
const big = L.gridW, W = big * CELLPX, blockPx = L.blk * CELLPX;
const STYLE = resolveStyle(); // 默认像素风（env GRID_WORLD_RENDER_STYLE=painterly 切回工笔）
const stylePhrase = pixelStylePhrase(design.paletteHint);
const LEGEND = SKIN_LEGEND;

// 干净结构草图缓冲（无传送口/接缝线）。
const buf = Buffer.alloc(W * W * 4);
for (let y = 0; y < big; y++) for (let x = 0; x < big; x++) { const c = PALETTE[L.grid[y][x]] || [255,0,255]; for (let dy=0; dy<CELLPX; dy++) for (let dx=0; dx<CELLPX; dx++) { const i=((y*CELLPX+dy)*W+(x*CELLPX+dx))*4; buf[i]=c[0]; buf[i+1]=c[1]; buf[i+2]=c[2]; buf[i+3]=255; } }

// ① 风格基调板（text-to-image，仅出一张，统一全图风格 = 像素风）。
console.log(`[skin] 1) 生成画风样板…（${STYLE.id}）`);
const boardPrompt = `${STYLE.renderMode} 的"画风样板/材质参考表"，完全正俯视平铺。在一张图里并排展示本世界统一像素画风的关键质感小样：青草地、池水、石板路、院墙、室内木地板、屋顶、柜台、床、炉灶、铁砧、货架、桌案、摊位棚、木箱木桶、花圃、地标石。每种一小块，统一像素尺寸/色板/深色描边。另在样板一角画一个"尺寸校准小样"：一个正俯视的像素玩家角色，紧挨着一扇门和一张床并排，标明三者相对大小——门约一个角色宽、床约角色的1.5~2倍占地；此校准小样仅供尺寸参考，不代表地图中要出现人物。${stylePhrase} 除该校准小样外仅材质色块小样，无场景、无文字。`;
const board = await generateImage(boardPrompt, { aspectRatio: "1:1", logStep: "style-board" });
await sharp(board).png().toFile(`${OUT}/style-board.png`);

// Ark 多图参考（[样板, 草图]）；不支持/报错则抛出由调用方回退。
async function arkMultiRef(prompt, images) {
  const body = { model: MODEL, prompt, image: images.map((b) => `data:image/png;base64,${Buffer.from(b).toString("base64")}`), size: "2048x2048", response_format: "b64_json", watermark: false, n: 1 };
  const res = await fetch(`${BASE}/images/generations`, { method: "POST", headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 160)}`);
  const data = await res.json();
  const item = Array.isArray(data?.data) ? data.data[0] : null;
  if (item?.b64_json) return Buffer.from(item.b64_json, "base64");
  if (item?.url) { const r = await fetch(item.url); return Buffer.from(await r.arrayBuffer()); }
  throw new Error("no image in multiref response");
}

const t0 = Date.now();
const skinned = {};
let multiOk = 0, single = 0;
for (const cell of L.cells) {
  const crop = await sharp(buf, { raw: { width: W, height: W, channels: 4 } }).extract({ left: cell.col*blockPx, top: cell.row*blockPx, width: blockPx, height: blockPx }).png().toBuffer();
  const cellDesc = `本格是「${cell.area || ""}」——${cell.summary || ""}`;
  let out = null;
  // 优先：多图参考（样板锁风格 + 草图锁结构）
  const STRUCT = `请【严格保持结构草图中道路/水体/桥/建筑墙框/室内地板/门/家具(床/柜台/炉/砧/货架/桌)/摊位/树木/地标的位置、形状与大小】；结构草图的尺寸关系是权威，风格样板只决定材质配色不决定大小。以一个玩家角色为基本单位：门约一个角色宽、家具按够一人用绘制(角色的1~2倍占地、绝不占满房间)、房间紧凑可走且地面留出明显活动空地。标注为建筑的方框画成醒目实用的有人居住房屋(绝不缩成小方块、也绝不画成空旷巨型展示盒)，其米色地板区切顶露出室内与家具，不要盖满屋顶。配色含义：${LEGEND}`;
  try {
    out = await arkMultiRef(
      `提供两张参考图：第一张是本世界统一【像素画风样板】(只参考其配色/像素尺寸/描边/质感，不参考其布局)；第二张是本格【结构草图】。${STRUCT}。${stylePhrase} ${cellDesc}。`,
      [board, crop],
    );
    multiOk++;
  } catch (e) {
    // 回退：单图(草图) + 样板派生的统一风格 prompt
    try {
      out = await editImage(
        `${STYLE.renderMode}、完全正俯视的游戏地图切片。参考图是本格结构草图。${STRUCT}。${stylePhrase} ${cellDesc}。`,
        crop, { logStep: `skin-${cell.row}-${cell.col}` },
      );
      single++;
    } catch (e2) { console.log(`[skin] (${cell.row},${cell.col}) ✗ ${e2.message}`); continue; }
  }
  await sharp(out).png().toFile(`${OUT}/skin-${cell.row}-${cell.col}.png`);
  skinned[`${cell.row},${cell.col}`] = out;
  console.log(`[skin] (${cell.row},${cell.col}) ${cell.area || ""} ✓`);
}
// ③ 拼 3×3
const TS = 512, layers = [];
for (const cell of L.cells) { const b = skinned[`${cell.row},${cell.col}`]; if (!b) continue; const r = await sharp(b).resize(TS, TS, { fit: "fill" }).png().toBuffer(); layers.push({ input: r, left: cell.col*TS, top: cell.row*TS }); }
if (layers.length) await sharp({ create: { width: TS*L.n, height: TS*L.n, channels: 4, background: "#ffffff" } }).composite(layers).png().toFile(`${OUT}/skinned-stitched.png`);
console.log(`[skin] 完成 ${((Date.now()-t0)/1000).toFixed(0)}s，${Object.keys(skinned).length}/${L.cells.length} 块（多图参考 ${multiOk} / 单图回退 ${single}）-> ${OUT}`);
