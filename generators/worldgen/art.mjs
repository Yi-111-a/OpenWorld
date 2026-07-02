// 新链路 C · 美术层 (Step 4-7):拼提示词 → 图生图逐格出图 → 硬恢复重叠带 → 拼接。
//
// 大量复用 generators/outpaint-grid-apimart.mjs 的思想与工具:
//   - curl 封装(curlJson/curlDownload,走本机代理、带重试)
//   - apimart 异步 submit → poll /tasks/{id} → download 流程
//   - 参数(model=gpt-image-2 或 env APIMART_MODEL, size="1:1", resolution="2k", quality="medium")
//   - sharp resize 到统一单位尺寸
//   - 硬恢复重叠带 buildComps/composite(OVERLAP=0.15)
//   - N×M 通用拼接 stitched
//
// 与原脚本不同点:
//   - 格键为 cell_行_列(从 0),中枢格 = 正中格,先纯文生图出中枢 → 作全局参考图 → 其余格 img2img。
//   - 方向/接边说明由行列坐标「代码推导」,不写死院落名。
//   - 支持 WORLDGEN_FAKE=1 离线占位模式(不调 apimart,sharp 生成带格标的纯色 PNG),照样 resize+硬恢复+拼接。
//
// 契约:
//   读 <runDir>/world-design.json { globalStyle:{artStyle,era,palette,mood}, gridCols, gridRows }
//   读 <runDir>/layout.json       { cells: { cell_R_C: { area, content, characters, edgeNotes } } }
//   产 <runDir>/tiles/cell_R_C.png(每格) 与 <runDir>/stitched.png
//
// CLI: node generators/worldgen/art.mjs <runDir>

import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { spawnSync } from "child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs";

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, "../../.env") });
const sharp = (await import("sharp")).default;

// —— apimart 参数(与 outpaint-grid-apimart.mjs 等价) ——
const BASE = (process.env.APIMART_BASE_URL || "https://api.apimart.ai/v1").replace(/\/+$/, "");
const MODEL = process.env.APIMART_MODEL || "gpt-image-2";
const KEY = process.env.APIMART_API_KEY || "";
const FAKE = process.env.WORLDGEN_FAKE === "1";
const ONLY_CENTER = process.env.WORLDGEN_ONLY_CENTER === "1"; // 只出中枢一张(便宜预览),跳过其余格与拼接
// 出图模式:baseline(默认)=先出一整张连续草图作结构基线,切片喂每格(接缝对齐的根本解);
//          chain=v2 链式外扩(参考真实邻居,无全局基线)。
// baseline 思路与本仓库 Phase 11-13 的 grid-global-art-preview + grid-global-seamless-skin 同源:
// 全局定结构(道路/水系跨格连续,因为来自同一张图),分块出细节;切片只当"结构权威",画风由提示词重绘。
const MODE = process.env.WORLDGEN_MODE || "baseline";
const OVERLAP = 0.15, STEP = 1 - OVERLAP, SIZE = "1:1", RESOLUTION = "2k", QUALITY = "medium";
// fake 模式下的单位尺寸(真实模式由中枢图 metadata 决定)
const FAKE_UNIT = Number(process.env.WORLDGEN_FAKE_UNIT || 256);

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const sleepSync = (ms) => spawnSync(process.execPath, ["-e", `setTimeout(()=>{}, ${ms})`]);

// ============ 固定文案(写死) ============
const PIXEL_TEMPLATE =
  "高精细像素艺术地图，严格90°垂直俯视视角，游戏地图风格，去屋顶建筑剖面展示，模块化建筑布局，清晰可读的空间结构，建筑内部与外部环境同时可见。所有建筑内部的每一个房间都必须可进入，房间之间不要出现门板、关闭的门或无法通行的隔断，改为开放式通道或墙体缺口，保证整栋建筑内部所有房间彼此连通。每一整栋建筑至少要有一个位置直接连接外部道路，使建筑内部能够从外部进入，整体地图中所有区域、道路、庭院、房间之间都应保持可通行、可到达，不出现死路、封闭空间或无法进入的区域。地图包含房间、庭院、道路、水体、植被和装饰元素，层次丰富，细节密集但整体规整，统一比例，路径清晰，适合RPG游戏场景设计，像素边缘清楚，色彩柔和自然，装饰丰富，环境叙事感强，无人物，无文字，无UI。";
const REINFORCE =
  "所有房间、庭院、道路必须完全连通；禁止出现装饰性假门、封闭门、无法进入的房间、无出口建筑、死胡同和不可达区域。";
const NEGATIVE =
  "负向:等距视角，斜视角，透视镜头，屋顶遮挡室内，关闭的门，门板，锁住的房间，封闭空间，不连通布局，死路，不可进入区域，人物，文字，UI，水印，模糊，低细节。";

// ============ 坐标/键工具 ============
const cellKey = (r, c) => `cell_${r}_${c}`;
const parseKey = (k) => { const m = /^cell_(\d+)_(\d+)$/.exec(k); return m ? { r: +m[1], c: +m[2] } : null; };

// 由行列坐标推导方向/边缘接边说明(不写死院落名)。
// 逻辑镜像 outpaint-grid-apimart.mjs 的 EDGE/DIRCN 语义:
//   有上邻 → 上边缘要接续;有下邻 → 下边缘;有左邻 → 左边缘;有右邻 → 右边缘。
function positionEdgeNote(r, c, rows, cols) {
  const hasUp = r > 0, hasDown = r < rows - 1, hasLeft = c > 0, hasRight = c < cols - 1;
  const vLabel = hasUp && hasDown ? "中部行" : hasUp ? "底部行" : hasDown ? "顶部行" : "唯一行";
  const hLabel = hasLeft && hasRight ? "中部列" : hasLeft ? "最右列" : hasRight ? "最左列" : "唯一列";
  const edges = [];
  if (hasUp) edges.push("上边缘需与上方相邻地块自然接续(院墙/主路/水系跨格对齐延续)");
  if (hasDown) edges.push("下边缘需与下方相邻地块自然接续");
  if (hasLeft) edges.push("左边缘需与左侧相邻地块自然接续");
  if (hasRight) edges.push("右边缘需与右侧相邻地块自然接续");
  const posDesc = `本格位于 ${rows}×${cols} 网格的第 ${r} 行第 ${c} 列(${vLabel}/${hLabel})`;
  const edgeDesc = edges.length
    ? edges.join(";") + "。接边后必须立即过渡到本格新内容,绝不镜像/复制邻块边缘结构。"
    : "四周皆为地图外沿,自成边界。";
  return `${posDesc}。${edgeDesc}`;
}

// ============ 提示词拼装 ============
function buildPrompt(cell, globalStyle, r, c, rows, cols, refNote = "") {
  const gs = globalStyle || {};
  const styleLine = `【画风】${gs.artStyle || "高精细像素艺术 / pixel art"};${gs.era || ""};主色 ${gs.palette || ""};${gs.mood || ""}。`;
  const content = `【本格内容】${(cell && cell.content) || ""}`;
  const layoutEdge = (cell && cell.edgeNotes) ? cell.edgeNotes : "";
  // 链式外扩:有主参考邻居时用 refNote(强指令);无(中枢)时用坐标推导说明。
  const edgeCore = refNote ? refNote : positionEdgeNote(r, c, rows, cols);
  const edge = `【接边】${layoutEdge}${layoutEdge ? " " : ""}${edgeCore}`;
  return [styleLine, PIXEL_TEMPLATE, content, edge, REINFORCE, NEGATIVE].join(" ");
}

// PNG buffer → data URI(作 img2img 参考)
function toDataUri(buf) { return `data:image/png;base64,${buf.toString("base64")}`; }

// 选「主参考邻居」:在已生成的正交邻居里,取到中枢曼哈顿距离最小者(即朝中枢方向的那个),
// 平票优先水平邻居。返回 { key, note }:note 明确"本格某边须与参考图对侧边无缝接续"。
function pickPrimaryRef(r, c, done, cr, cc) {
  const cands = [
    { nr: r - 1, nc: c, curSide: "上", refSide: "下", horiz: false },
    { nr: r + 1, nc: c, curSide: "下", refSide: "上", horiz: false },
    { nr: r, nc: c - 1, curSide: "左", refSide: "右", horiz: true },
    { nr: r, nc: c + 1, curSide: "右", refSide: "左", horiz: true },
  ].filter((n) => done[cellKey(n.nr, n.nc)]);
  if (!cands.length) return null;
  cands.sort((a, b) => {
    const da = Math.abs(a.nr - cr) + Math.abs(a.nc - cc);
    const db = Math.abs(b.nr - cr) + Math.abs(b.nc - cc);
    if (da !== db) return da - db;
    return (a.horiz === b.horiz) ? 0 : (a.horiz ? -1 : 1);
  });
  const p = cands[0];
  const note = `【接边·链式外扩】提供的参考图是本格${p.curSide}侧紧邻的已完成地块;本格的${p.curSide}边缘必须与参考图的${p.refSide}边缘严格无缝接续,道路/水系/院墙在该边界对齐延续;接边后立即过渡到本格自身的新内容,不要镜像或复制参考图的其余部分。`;
  return { key: cellKey(p.nr, p.nc), note };
}

// ============ baseline 模式:全局草图基线 ============
// 从 layout.json 拼「整幅世界草图」的出图提示词:逐行列出各格身份,强调道路/水系跨区连续。
function buildBaselinePrompt(design, cells, rows, cols) {
  const gs = design.globalStyle || {};
  const styleLine = `【画风】${gs.artStyle || "高精细像素艺术 / pixel art"};${gs.era || ""};主色 ${gs.palette || ""};${gs.mood || ""}。`;
  // 每格取 content 的第一小节(如"本格为『潇湘馆』——江南竹院")作为简短身份标签。
  const rowsDesc = [];
  for (let r = 0; r < rows; r++) {
    const parts = [];
    for (let c = 0; c < cols; c++) {
      const cell = cells[cellKey(r, c)] || {};
      const brief = String(cell.content || cell.area || "").split(/[：:]/)[0].replace(/^本格为/, "") || cell.area || `格${r},${c}`;
      parts.push(`第${c + 1}列=${brief}`);
    }
    rowsDesc.push(`第${r + 1}行(从左到右):${parts.join("、")}`);
  }
  return [
    styleLine,
    `一整张连续的完整世界正俯视地图(90度垂直俯视、正交投影),不是分块拼贴——如同一位画师一次画完,整图同一套笔触/光照/像素颗粒。`,
    `整图按 ${rows}×${cols} 个功能区布局:${rowsDesc.join(";")}。每个功能区占据画面对应的均等区域,位置不得互换。`,
    `【结构要求·最重要】贯通全图的青石板主路网与水系必须跨区域连续:道路从一个区穿入相邻区时必须在同一位置无缝延续,水面/河渠跨区不断流;各功能区之间全部有道路相连,不出现死路与不可达区域。`,
    `所有建筑去屋顶、作俯视剖面,直接看到室内地面与家具;建筑内部房间用开放缺口连通,每栋建筑至少一个开口接外部道路。`,
    `无人物,无动物,无文字,无UI,无水印;画面铺满整幅、不留白。`,
    NEGATIVE,
  ].join(" ");
}

// 每格草图切片的接边说明(baseline 模式,取代链式外扩 refNote)。
const BASELINE_REF_NOTE =
  `【接边·全局草图基线】提供的参考图是「整幅世界草图」中本格位置的裁剪,它是结构权威:本格中道路、水系、` +
  `院墙、建筑的位置/形状/走向必须与参考图严格一致,尤其贯穿画面边缘的道路与水面必须保持在与参考图完全相同的` +
  `位置穿出边缘(相邻地块由同一张草图裁出,只有位置一致接缝才能对上);参考图上若已叠加相邻地块的真实像素条带,` +
  `该条带区域必须原样无缝延续。但绝不能把草图的粗糙色块/模糊笔触当作最终画风照搬——请以高精细像素艺术重绘、` +
  `细化并丰富本格内容。`;

// 把整张草图按重叠几何切出 cell (r,c) 的切片:草图先等比映射到「拼接总尺寸」坐标系,再取该格 W×H 区域。
async function sliceBaseline(baselineBuf, r, c, W, H, rows, cols) {
  const fW = 1 + (cols - 1) * STEP, fH = 1 + (rows - 1) * STEP; // 拼接总尺寸系数
  const SWP = Math.round(fW * W), SHP = Math.round(fH * H);
  const canvas = await sharp(baselineBuf).resize(SWP, SHP, { fit: "fill" }).png().toBuffer();
  const left = Math.min(SWP - W, Math.round(c * STEP * W));
  const top = Math.min(SHP - H, Math.round(r * STEP * H));
  return sharp(canvas).extract({ left, top, width: W, height: H }).png().toBuffer();
}

// ============ curl(带重试;走系统 curl,继承本机代理) ============
function curlJson(method, url, bodyObj, outDir) {
  const args = ["-sS", "--retry", "2", "-m", "300", "-X", method, url, "-H", `Authorization: Bearer ${KEY}`, "-H", "Content-Type: application/json"];
  if (bodyObj) { const tmp = join(outDir, "_payload.json"); writeFileSync(tmp, JSON.stringify(bodyObj)); args.push("--data", `@${tmp}`); }
  let last = "";
  for (let a = 1; a <= 4; a++) {
    const rr = spawnSync("curl", args, { encoding: "utf8", maxBuffer: 1 << 28 });
    if (rr.status === 0) { try { return JSON.parse(rr.stdout); } catch { last = `非JSON:${(rr.stdout || "").slice(0, 160)}`; } }
    else last = rr.stderr || String(rr.status);
    if (a < 4) sleepSync(3000);
  }
  throw new Error(`curl 失败: ${last}`);
}
function curlDownload(url, outFile) {
  for (let a = 1; a <= 4; a++) { const rr = spawnSync("curl", ["-sS", "--retry", "3", "-m", "180", "-o", outFile, url], { encoding: "utf8" }); if (rr.status === 0) return; if (a < 4) sleepSync(3000); }
  throw new Error("下载失败");
}

// ============ apimart 异步 submit → poll → download → 单位尺寸 buffer ============
async function generateTile(prompt, imageUrls, W, H, outDir, tag) {
  const body = { model: MODEL, prompt, n: 1, size: SIZE, resolution: RESOLUTION, quality: QUALITY };
  if (imageUrls && imageUrls.length) body.image_urls = imageUrls;
  const submit = curlJson("POST", `${BASE}/images/generations`, body, outDir);
  const taskId = submit?.data?.[0]?.task_id;
  if (!taskId) throw new Error("无 task_id: " + JSON.stringify(submit).slice(0, 160));
  let url = null;
  for (let i = 0; i < 120; i++) {
    await sleep(5000);
    const q = curlJson("GET", `${BASE}/tasks/${taskId}`, null, outDir);
    const d = q?.data || {};
    if (d.status === "completed") { url = d?.result?.images?.[0]?.url?.[0]; break; }
    if (d.status === "failed") throw new Error("任务失败: " + JSON.stringify(d.error || d).slice(0, 160));
  }
  if (!url) throw new Error("轮询超时");
  const rawFile = join(outDir, `_${tag}_raw.png`);
  curlDownload(url, rawFile);
  return await sharp(readFileSync(rawFile)).resize(W, H, { fit: "fill" }).png().toBuffer();
}

// ============ fake 占位图(离线) ============
// 不同格不同底色(HSL 环遍历),叠加格标文字,尺寸 = 单位尺寸。
async function fakeTile(r, c, rows, cols, W, H) {
  const total = rows * cols, idx = r * cols + c;
  const hue = Math.round((idx / Math.max(1, total)) * 360);
  const { r: rr, g: gg, b: bb } = hslToRgb(hue, 55, 55);
  const label = cellKey(r, c);
  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${W}" height="${H}" fill="rgb(${rr},${gg},${bb})"/>
    <rect x="2" y="2" width="${W - 4}" height="${H - 4}" fill="none" stroke="rgba(0,0,0,0.5)" stroke-width="4"/>
    <text x="50%" y="50%" font-family="monospace" font-size="${Math.round(W / 10)}" fill="white" text-anchor="middle" dominant-baseline="middle">${label}</text>
  </svg>`;
  return await sharp(Buffer.from(svg)).png().toBuffer();
}
function hslToRgb(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return { r: Math.round(255 * f(0)), g: Math.round(255 * f(8)), b: Math.round(255 * f(4)) };
}

// ============ 硬恢复重叠带(镜像 outpaint-grid-apimart.mjs 的 neighborsOf/buildComps) ============
// 用连续坐标定位每格左上角:cell_R_C 的 grid 坐标 = { x: C*STEP, y: R*STEP }。
function gridPos(r, c) { return { x: c * STEP, y: r * STEP }; }
function neighborsOf(r, c, done, rows, cols) {
  const t = gridPos(r, c);
  const out = [];
  for (const key of Object.keys(done)) {
    const p = parseKey(key); if (!p) continue;
    const n = gridPos(p.r, p.c);
    if (n.x < t.x + 1 && n.x + 1 > t.x && n.y < t.y + 1 && n.y + 1 > t.y) out.push(key);
  }
  return out;
}
async function buildComps(r, c, done, W, H, rows, cols) {
  const t = gridPos(r, c);
  const comps = [];
  for (const nk of neighborsOf(r, c, done, rows, cols)) {
    const p = parseKey(nk), n = gridPos(p.r, p.c);
    const offX = Math.round((n.x - t.x) * W), offY = Math.round((n.y - t.y) * H);
    const ix0 = Math.max(0, offX), iy0 = Math.max(0, offY), ix1 = Math.min(W, offX + W), iy1 = Math.min(H, offY + H);
    if (ix1 <= ix0 || iy1 <= iy0) continue;
    const sub = await sharp(done[nk]).extract({ left: ix0 - offX, top: iy0 - offY, width: ix1 - ix0, height: iy1 - iy0 }).png().toBuffer();
    comps.push({ input: sub, left: ix0, top: iy0 });
  }
  return comps;
}

// ============ 主流程 ============
export async function runArt({ runDir }) {
  if (!runDir) throw new Error("runArt 需要 { runDir }");
  const designPath = join(runDir, "world-design.json");
  const layoutPath = join(runDir, "layout.json");
  if (!existsSync(designPath)) throw new Error(`缺少 ${designPath}`);
  if (!existsSync(layoutPath)) throw new Error(`缺少 ${layoutPath}`);
  if (!FAKE && !KEY) { console.error("✗ 未设置 APIMART_API_KEY(如需离线,置 WORLDGEN_FAKE=1)"); process.exit(1); }

  const design = JSON.parse(readFileSync(designPath, "utf8"));
  const layout = JSON.parse(readFileSync(layoutPath, "utf8"));
  const cols = Number(design.gridCols), rows = Number(design.gridRows);
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1)
    throw new Error(`gridCols/gridRows 非法: ${design.gridCols}×${design.gridRows}`);
  const cells = layout.cells || {};
  const globalStyle = design.globalStyle || {};

  const tilesDir = join(runDir, "tiles");
  mkdirSync(tilesDir, { recursive: true });

  // 中枢格
  const cr = Math.floor(rows / 2), cc = Math.floor(cols / 2);
  const centerKey = cellKey(cr, cc);

  console.log(`[worldgen-art] ${rows}×${cols} 网格;中枢=${centerKey};模式=${FAKE ? "FAKE(离线)" : `apimart·${MODE}`}`);

  // —— baseline 模式:先拿到「整幅世界草图」(1 次调用;runDir/baseline.png 存在则复用,支持续跑) ——
  let baselineBuf = null;
  if (!FAKE && MODE === "baseline") {
    const baselinePath = join(runDir, "baseline.png");
    if (existsSync(baselinePath)) {
      console.log(`[worldgen-art] 复用已存在的全局草图 baseline.png`);
      baselineBuf = readFileSync(baselinePath);
    } else {
      const bPrompt = buildBaselinePrompt(design, cells, rows, cols);
      console.log(`[worldgen-art] 出全局草图基线(1 张整图,纯文生图)…`);
      const submit = curlJson("POST", `${BASE}/images/generations`, { model: MODEL, prompt: bPrompt, n: 1, size: SIZE, resolution: RESOLUTION, quality: QUALITY }, runDir);
      const taskId = submit?.data?.[0]?.task_id;
      if (!taskId) throw new Error("草图无 task_id: " + JSON.stringify(submit).slice(0, 160));
      let url = null;
      for (let i = 0; i < 120; i++) {
        await sleep(5000);
        const q = curlJson("GET", `${BASE}/tasks/${taskId}`, null, runDir);
        const d = q?.data || {};
        if (d.status === "completed") { url = d?.result?.images?.[0]?.url?.[0]; break; }
        if (d.status === "failed") throw new Error("草图任务失败: " + JSON.stringify(d.error || d).slice(0, 160));
      }
      if (!url) throw new Error("草图轮询超时");
      curlDownload(url, baselinePath);
      baselineBuf = readFileSync(baselinePath);
      console.log(`[worldgen-art] 全局草图已存 -> ${baselinePath}`);
    }
  }

  // 决定单位尺寸 W×H:真实模式由中枢图决定;fake 模式用 FAKE_UNIT。
  let W, H, centerBuf, centerDataUri = null;

  if (FAKE) {
    W = H = FAKE_UNIT;
    centerBuf = await fakeTile(cr, cc, rows, cols, W, H);
  } else if (existsSync(join(tilesDir, `${centerKey}.png`))) {
    // 复用已生成的中枢图作全局参考(可续跑/省一次调用)
    console.log(`[worldgen-art] 复用已存在的中枢图 ${centerKey}.png 作参考(跳过重出,省一次调用)`);
    centerBuf = await sharp(readFileSync(join(tilesDir, `${centerKey}.png`))).png().toBuffer();
    const meta = await sharp(centerBuf).metadata();
    W = meta.width; H = meta.height;
    centerDataUri = `data:image/png;base64,${centerBuf.toString("base64")}`;
  } else {
    // baseline 模式:中枢也以草图切片作 img2img 参考(结构服从草图);chain 模式:纯文生图。
    let centerRefUris = null;
    let centerRefNote = "";
    if (MODE === "baseline" && baselineBuf) {
      const bMeta = await sharp(baselineBuf).metadata();
      const unit0 = Math.round(bMeta.width / (1 + (cols - 1) * STEP));
      const crop = await sliceBaseline(baselineBuf, cr, cc, unit0, unit0, rows, cols);
      centerRefUris = [toDataUri(crop)];
      centerRefNote = BASELINE_REF_NOTE;
    }
    const prompt = buildPrompt(cells[centerKey], globalStyle, cr, cc, rows, cols, centerRefNote);
    console.log(`[worldgen-art] 出中枢 ${centerKey}(${centerRefUris ? "img2img·草图切片" : "纯文生图"})…`);
    const centerBody = { model: MODEL, prompt, n: 1, size: SIZE, resolution: RESOLUTION, quality: QUALITY };
    if (centerRefUris) centerBody.image_urls = centerRefUris;
    const submit = curlJson("POST", `${BASE}/images/generations`, centerBody, runDir);
    const taskId = submit?.data?.[0]?.task_id;
    if (!taskId) throw new Error("中枢无 task_id: " + JSON.stringify(submit).slice(0, 160));
    let url = null;
    for (let i = 0; i < 120; i++) {
      await sleep(5000);
      const q = curlJson("GET", `${BASE}/tasks/${taskId}`, null, runDir);
      const d = q?.data || {};
      if (d.status === "completed") { url = d?.result?.images?.[0]?.url?.[0]; break; }
      if (d.status === "failed") throw new Error("中枢任务失败: " + JSON.stringify(d.error || d).slice(0, 160));
    }
    if (!url) throw new Error("中枢轮询超时");
    const rawFile = join(runDir, `_${centerKey}_raw.png`);
    curlDownload(url, rawFile);
    centerBuf = await sharp(readFileSync(rawFile)).png().toBuffer();
    const meta = await sharp(centerBuf).metadata();
    W = meta.width; H = meta.height;
    centerDataUri = `data:image/png;base64,${centerBuf.toString("base64")}`;
  }

  console.log(`[worldgen-art] 单位尺寸 ${W}×${H}`);

  const done = {};
  done[centerKey] = centerBuf;
  await sharp(centerBuf).png().toFile(join(tilesDir, `${centerKey}.png`));

  // 只出中枢预览:保存中枢图后即返回,不出其余格、不拼接(省 API 花费)。
  if (ONLY_CENTER) {
    console.log(`[worldgen-art] ONLY_CENTER=1 → 只出中枢 ${centerKey},跳过其余 ${rows * cols - 1} 格与拼接。`);
    return { runDir, unit: { W, H }, tiles: 1, ok: 1, fb: 0, onlyCenter: true, centerKey, centerTile: join(tilesDir, `${centerKey}.png`) };
  }

  // 生成顺序:中枢已出;其余格按到中枢的曼哈顿距离升序(近的先出,便于接边),同距按行列。
  const order = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (r === cr && c === cc) continue;
    order.push({ r, c, d: Math.abs(r - cr) + Math.abs(c - cc) });
  }
  order.sort((a, b) => a.d - b.d || a.r - b.r || a.c - b.c);

  let ok = 0, fb = 0;
  for (const { r, c } of order) {
    const key = cellKey(r, c);
    const comps = await buildComps(r, c, done, W, H, rows, cols);
    let tile = null;
    try {
      if (FAKE) {
        tile = await fakeTile(r, c, rows, cols, W, H);
      } else if (MODE === "baseline" && baselineBuf) {
        // baseline 模式:参考图 = 本格草图切片 + 已生成邻居的真实像素重叠条(叠上去)。
        // 结构来自同一张草图 → 相邻格切片天然连续,接缝的根本保证;邻居真实条带进一步钉死画风与像素。
        let crop = await sliceBaseline(baselineBuf, r, c, W, H, rows, cols);
        if (comps.length) crop = await sharp(crop).composite(comps).png().toBuffer();
        const prompt = buildPrompt(cells[key], globalStyle, r, c, rows, cols, BASELINE_REF_NOTE);
        console.log(`[worldgen-art] ${key} 参考=草图切片+${comps.length}邻带 → 提交(img2img·baseline)…`);
        tile = await generateTile(prompt, [toDataUri(crop)], W, H, runDir, key);
      } else {
        // 链式外扩:参考「朝中枢方向、已生成的真实邻居」,而非一律参考中枢。
        const ref = pickPrimaryRef(r, c, done, cr, cc);
        const refKey = ref ? ref.key : centerKey;
        const refUri = toDataUri(done[refKey] || centerBuf);
        const prompt = buildPrompt(cells[key], globalStyle, r, c, rows, cols, ref ? ref.note : "");
        console.log(`[worldgen-art] ${key} 参考=${refKey} 邻居=${neighborsOf(r, c, done, rows, cols).join("+")} → 提交(img2img·链式外扩)…`);
        tile = await generateTile(prompt, [refUri], W, H, runDir, key);
      }
      // 硬恢复重叠带(不靠模型保证接缝)
      if (comps.length) tile = await sharp(tile).composite(comps).png().toBuffer();
      ok++;
      console.log(`   ✓ ${key} 完成`);
    } catch (e) {
      console.log(`   ✗ ${key} 失败,降级用重叠模板: ${e.message}`);
      tile = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(comps).png().toBuffer();
      fb++;
    }
    done[key] = tile;
    await sharp(tile).png().toFile(join(tilesDir, `${key}.png`));
  }

  // ============ 拼接(通用 N×M) ============
  // 每格左上角像素坐标 = (c*STEP*W, r*STEP*H);画布覆盖全部格。
  const positions = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (done[cellKey(r, c)]) positions.push({ r, c });
  const xs = positions.map((p) => p.c * STEP), ys = positions.map((p) => p.r * STEP);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const maxX = Math.max(...xs) + 1, maxY = Math.max(...ys) + 1;
  const SWP = Math.round((maxX - minX) * W), SHP = Math.round((maxY - minY) * H);
  // 先画中枢再画外圈(与原脚本一样,让重叠带上层覆盖下层,接缝干净)。
  positions.sort((a, b) => (Math.abs(a.r - cr) + Math.abs(a.c - cc)) - (Math.abs(b.r - cr) + Math.abs(b.c - cc)));
  const layers = positions.map((p) => ({
    input: done[cellKey(p.r, p.c)],
    left: Math.round((p.c * STEP - minX) * W),
    top: Math.round((p.r * STEP - minY) * H),
  }));
  const stitchedPath = join(runDir, "stitched.png");
  await sharp({ create: { width: SWP, height: SHP, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(layers).png().toFile(stitchedPath);

  console.log(`[worldgen-art] 完成 ${ok} 生成 / ${fb} 降级 → ${stitchedPath} (${SWP}×${SHP})`);
  return { runDir, unit: { W, H }, tiles: positions.length, ok, fb, stitched: stitchedPath, stitchedSize: { W: SWP, H: SHP } };
}

// ============ CLI ============
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const runDir = process.argv[2];
  if (!runDir) { console.error("用法: node generators/worldgen/art.mjs <runDir>"); process.exit(1); }
  runArt({ runDir }).catch((e) => { console.error("✗ runArt 失败:", e.message); process.exit(1); });
}
