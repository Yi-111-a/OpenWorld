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
// 出图模式:
//   slice(默认)  = 只出一整张连续草图(建议 WORLDGEN_RESOLUTION=4k),按重叠几何**直接切成 9 格当成品**。
//                  零接缝、色调统一、1 次调用。v3 实测教训:逐格 img2img 细化是"整张重画",每格几何/色调
//                  各自漂移,相邻格漂移不一致 → 接缝必然重现;草图本身一张图 → 天然无缝。故砍掉细化步。
//   baseline     = v3:草图作结构基线,每格再 img2img 细化(细节更高但接缝有漂移,1+9 次调用)。
//   chain        = v2:链式外扩参考真实邻居(无全局基线,接缝最差)。
const MODE = process.env.WORLDGEN_MODE || "slice";
// 草图提供方(v5-v7 实测结论):
//   apimart(默认) = gpt-image-2 构图/画风最精美,但顶格 1254² → 配合下方 Seedream 忠实超分到 4096(v7 配方,共 2 次调用)。
//   ark          = Seedream 直出 4096(1 次调用),布局准但画风较简明(v6);apimart 通道不可用时的备选。
const BASELINE_PROVIDER = process.env.WORLDGEN_BASELINE_PROVIDER || "apimart";
const OVERLAP = 0.15, STEP = 1 - OVERLAP, SIZE = "1:1", QUALITY = "medium";
const RESOLUTION = process.env.WORLDGEN_RESOLUTION || "2k"; // slice 模式建议 4k(整图切格,每格≈B/2.7px)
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
// 方位词:把 (r,c) 转成自然方位描述(西北角/正北/正中…),避免"第几行第几列"诱导模型画出九宫格拼板。
function positionWord(r, c, rows, cols) {
  const v = r === 0 ? "北" : r === rows - 1 ? "南" : "";
  const h = c === 0 ? "西" : c === cols - 1 ? "东" : "";
  if (!v && !h) return "正中央";
  if (v && h) return `${h === "西" ? "西" : "东"}${v}角`;
  return `正${v || h}`;
}

// 硬约束话术源自 generators/map/src/grid-global-art-preview.mjs(针对 Seedream 实战打磨:
// 反等距/反屋顶/反日式/反分块),v5 教训:提到"3×3/行列"会诱导模型画成九块拼板+格线。
function buildBaselinePrompt(design, cells, rows, cols) {
  const gs = design.globalStyle || {};
  const areaDesc = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const cell = cells[cellKey(r, c)] || {};
    const brief = String(cell.content || cell.area || "").split(/[：:]/)[0].replace(/^本格为/, "") || cell.area || "";
    areaDesc.push(`${positionWord(r, c, rows, cols)}是${brief}`);
  }
  return [
    `【最高优先级、不可违反】视角必须是完全垂直的正上方俯视(90度俯角、正交投影),如同从飞机正下方拍摄地面——不是等距(isometric)、不是45度、不是2.5D、不是任何带透视消失点的斜视角;所有建筑、道路、水体、树木都只能呈现"从正上方看到的平面轮廓",不能有任何一面墙、一个屋顶斜面以立体透视方式向画面内侧倾斜显现,建筑外框必须与画面边缘横平竖直。`,
    `【最高优先级、不可违反】每一栋建筑都必须是完全去除屋顶的俯视剖面图——从正上方直接看到室内地板、家具与墙体轮廓,绝对不能画出完整屋顶、瓦片、屋脊、坡面或任何遮盖建筑内部的顶面结构;即使是佛庵/寺庙也一律切顶,没有例外。`,
    `【最高优先级、不可违反】这是一整张连续的世界地图,如同一位画师一次画完——绝对不得把画面分成若干块/格/面板,不得出现任何笔直的分界线、画框、边框或独立的小方框区域;草地、水面、道路、树林在整幅画面内自然连续过渡,禁止在任何位置出现把画面切开的直线接缝。`,
    `【最高优先级、不可违反】所有建筑一律为中国清代古典园林风格——朱漆或原木廊柱、雕花木窗棂、白墙灰砖回廊;绝不允许日式神社元素(鸟居/石灯笼/白砂庭院/注连绳)。`,
    `【最高优先级、不可违反·全图无门】整张图上绝对不能出现任何"门"物件——没有门扇、门板、门框、门槛、门楼;中式园林最常见的月洞门(圆形门圈)、垂花门、牌坊、影壁挡门也一律禁止画出。所有出入口一律画成围墙或外墙上的开放缺口:缺口处墙体自上而下整段切除、完全中断,缺口上方不得有门楣/横梁/牌匾等任何东西(是开放的"| |"型豁口,不是"n"型门洞),并且路面材质必须从缺口外一直连续铺进院内直到室内地板,让人一眼看出可以直接走进去、没有任何东西挡着。`,
    `【最高优先级、不可违反·全图连通】青石板主路网必须触达每一个院落和每一栋建筑:每个院落的围墙至少开 1~2 个缺口,并有一条支路从主路穿过缺口、延伸进院内、直达建筑室内地板;绝不允许出现四面围墙完全封闭、没有任何缺口的院子,也绝不允许任何一栋建筑、一个房间与道路网隔绝——从图上任何一个房间出发,沿"室内地板→墙体缺口→院内小径→围墙缺口→主路"必须能走到图上任何其他院落;道路跨越水面处必须画桥,全图不存在死路、孤岛与不可达区域。`,
    `【画风】${gs.artStyle || "高精细像素艺术 / pixel art"};${gs.era || ""};主色 ${gs.palette || ""};${gs.mood || ""}。像素颗粒统一、描边清晰、色彩柔和;地表大面积区域用 2~3 阶明暗的成簇色块表现质感,不用细碎噪点。`,
    `世界地标方位(大致合理即可,自然融为一片园林,不要为每处地标画边界框):${areaDesc.join(";")}。`,
    `【结构要求】一张贯通全图的青石板主路网把所有院落连起来,并有连续水系蜿蜒穿过多个区域(跨区不断流、道路过水处有桥);建筑内部房间之间也用开放缺口连通,不画任何门。`,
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

  // —— baseline/slice 模式:先拿到「整幅世界草图」(1 次调用;runDir/baseline.png 存在则复用,支持续跑) ——
  let baselineBuf = null;
  if (!FAKE && (MODE === "baseline" || MODE === "slice")) {
    const baselinePath = join(runDir, "baseline.png");
    if (existsSync(baselinePath)) {
      console.log(`[worldgen-art] 复用已存在的全局草图 baseline.png`);
      baselineBuf = readFileSync(baselinePath);
    } else if (BASELINE_PROVIDER === "ark" && process.env.IMAGE_GEN_API_KEY) {
      // 火山 Seedream:显式像素尺寸(默认 4096x4096,可用 IMAGE_GEN_SIZE 覆盖),复用仓库现成 provider。
      if (!process.env.IMAGE_GEN_SIZE) process.env.IMAGE_GEN_SIZE = "4096x4096";
      const bPrompt = buildBaselinePrompt(design, cells, rows, cols);
      console.log(`[worldgen-art] 出全局草图基线(1 张整图,Seedream ${process.env.IMAGE_GEN_SIZE})…`);
      const { generateImage } = await import("../map/src/models/gemini-flash-img.mjs");
      const raw = await generateImage(bPrompt, { aspectRatio: "1:1", logStep: "worldgen-baseline", requestTimeoutMs: 300000 });
      writeFileSync(baselinePath, raw);
      baselineBuf = raw;
      console.log(`[worldgen-art] 全局草图已存 -> ${baselinePath}`);
    } else {
      const bPrompt = buildBaselinePrompt(design, cells, rows, cols);
      console.log(`[worldgen-art] 出全局草图基线(1 张整图,apimart 纯文生图)…`);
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

    // v7 配方:草图分辨率不足(apimart 顶格 1254²)→ Seedream img2img「忠实超分」到 4096(构图不动、只提细节)。
    // WORLDGEN_UPSCALE=0 可关。失败降级用原分辨率继续,不抛。
    if (MODE === "slice" && process.env.WORLDGEN_UPSCALE !== "0" && process.env.IMAGE_GEN_API_KEY) {
      const meta0 = await sharp(baselineBuf).metadata();
      if (meta0.width < 3000) {
        console.log(`[worldgen-art] 草图 ${meta0.width}² 分辨率不足 → Seedream 忠实超分到 4096…`);
        if (!process.env.IMAGE_GEN_SIZE) process.env.IMAGE_GEN_SIZE = "4096x4096";
        try {
          const { editImage } = await import("../map/src/models/gemini-flash-img.mjs");
          const instr = [
            "把这张俯视像素地图以更高分辨率精细重绘(超分细化)。",
            "总原则:构图、布局、建筑/道路/水体/院墙的位置、形状、走向与整体配色保持与原图一致。",
            "但必须同时完成两类定向修正(这是任务的一部分,不算违背一致性):",
            "①【拆门】原图中所有门扇、门板、门框、门楼、月洞门(圆形门圈)、垂花门、牌坊,一律改画为围墙上的开放缺口——缺口处墙体自上而下整段切除、上方无门楣横梁(开放的\"| |\"型豁口),路面材质从缺口外连续铺进院内直到室内地板;",
            "②【打通】若原图中存在四面围墙封闭、没有任何缺口的院落,或没有开口接路的建筑/房间,必须在其朝向最近道路的一侧墙上开出缺口,并画一条支路把它接进主路网——保证每个院落、每栋建筑、每个房间都与道路连通,全图无死路、无孤岛、无不可达区域;",
            "除上述两类修正外,不得移动/增删/变形任何结构。",
            "同时提升细节:更细腻统一的像素颗粒、更清晰的描边、更丰富的室内家具陈设与植被纹理;",
            "保持90度正上方俯视与去屋顶剖面;整张图连续、无分块边界线;无人物、无文字、无UI、无水印。",
          ].join("");
          const refined = await editImage(instr, baselineBuf, { imageSize: "4K", logStep: "worldgen-upscale", requestTimeoutMs: 280000 });
          writeFileSync(join(runDir, "baseline-raw.png"), baselineBuf);
          writeFileSync(baselinePath, refined);
          baselineBuf = refined;
          console.log(`[worldgen-art] 超分完成 → baseline.png(原低清图存 baseline-raw.png)`);
        } catch (e) {
          console.log(`[worldgen-art] 超分失败(${e.message})→ 用原分辨率草图继续`);
        }
      }
    }
  }

  // —— slice 模式:草图按重叠几何直接切格当成品(零接缝,不再逐格重画),切完即返回 ——
  if (!FAKE && MODE === "slice" && baselineBuf) {
    const bMeta = await sharp(baselineBuf).metadata();
    const fW = 1 + (cols - 1) * STEP, fH = 1 + (rows - 1) * STEP;
    const unit = Math.floor(Math.min(bMeta.width / fW, bMeta.height / fH));
    const SWP = Math.round(fW * unit), SHP = Math.round(fH * unit);
    console.log(`[worldgen-art] slice:草图 ${bMeta.width}×${bMeta.height} → 每格 ${unit}×${unit},直接切 ${rows}×${cols} 格`);
    const canvas = await sharp(baselineBuf).resize(SWP, SHP, { fit: "fill" }).png().toBuffer();
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const left = Math.min(SWP - unit, Math.round(c * STEP * unit));
      const top = Math.min(SHP - unit, Math.round(r * STEP * unit));
      await sharp(canvas).extract({ left, top, width: unit, height: unit }).png().toFile(join(tilesDir, `${cellKey(r, c)}.png`));
    }
    const stitchedPath = join(runDir, "stitched.png");
    await sharp(canvas).png().toFile(stitchedPath);
    console.log(`[worldgen-art] ✓ slice 完成:${rows * cols} 格 + stitched.png (${SWP}×${SHP}),接缝逐像素为零`);
    return { runDir, unit: { W: unit, H: unit }, tiles: rows * cols, ok: rows * cols, fb: 0, mode: "slice", stitched: stitchedPath, stitchedSize: { W: SWP, H: SHP } };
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
