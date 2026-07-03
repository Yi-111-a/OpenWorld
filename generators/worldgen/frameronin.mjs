// FrameRonin 式无限地图实验(赛博朋克):中心一块 → 从任意已完成块向外「续画」扩张。
// 机制(净室重写自 tools/frame-map-demo 研究的 FrameRonin map-stitch):
//   新块画布 = [与已完成邻居的重叠带贴上真实像素(不透明)] + [其余中性底]
//   → gpt-image-2 img2img "已完成部分不可改,向外续画" → 代码逐字节硬恢复重叠带 → 拼接。
// 用法:
//   node generators/worldgen/frameronin.mjs center <runDir>
//   node generators/worldgen/frameronin.mjs expand <runDir> <right|left|up|down> [fromX,fromY]
//   node generators/worldgen/frameronin.mjs stitch <runDir>
// env: APIMART_*(.env);OVERLAP=0.15;世界坐标单位=中心图尺寸(中心块 = 0,0)。
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { spawnSync } from "child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs";
const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, "../../.env") });
const sharp = (await import("sharp")).default;

const BASE = (process.env.APIMART_BASE_URL || "https://api.apimart.ai/v1").replace(/\/+$/, "");
const MODEL = process.env.APIMART_MODEL || "gpt-image-2";
const KEY = process.env.APIMART_API_KEY || "";
const OVERLAP = 0.15, STEP = 1 - OVERLAP;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sleepSync = (ms) => spawnSync(process.execPath, ["-e", `setTimeout(()=>{}, ${ms})`]);

// ============ 世界观与提示词(赛博朋克) ============
const STYLE = "高精细像素艺术,赛博朋克都市夜景;色板:霓虹青、品红、暗紫、沥青灰、警示黄;夜晚霓虹光污染氛围,湿漉路面反光;像素颗粒统一、描边清晰。";
const HARD = [
  "【视角】严格90度垂直正上方俯视(正交投影),非等距、非45度、无透视;",
  "【去屋顶】所有建筑完全去除屋顶,俯视直接看到室内地板、家具与墙体轮廓,没有例外;",
  "【无门】不得出现任何门扇/门板/门框,所有出入口都是墙上的开放豁口('| |'型,上方无门楣),路面从豁口连续铺进室内;每栋建筑至少一个豁口接街道;",
  "【比例基准·重要】以一个玩家角色的占地为基准单位:门洞豁口宽约1~1.5个角色,主街宽约4~6个角色,室内房间可容纳4~10个角色活动,单件家具占地约1~2个角色;全图严格按此比例绘制(不画出人物本身);",
  "【连通】全图所有区域可达:室内地板→豁口→人行道→马路连成一体,无死路、无封闭空间;",
  "无人物、无动物、无文字、无UI、无水印;画面铺满、不留白。",
].join("");
const NEG = "负向:等距视角,斜视角,透视,屋顶,门扇,门板,门框,人物,行人,文字,字母,数字,UI,水印,白天,阳光,模糊,低细节。";

const CENTER_CONTENT = [
  "画面内容:一个霓虹十字路口街区——正中沥青十字路口贯穿画面,四条街分别从画面上、下、左、右边缘正中穿出画面(路在边缘处不封闭),路面有发光全息贴地纹理、斑马线与导流箭头(纯图形、无文字);",
  "左上角一间义体诊所:去屋顶剖面露出手术台、器械柜、候诊长椅;右上角一间小面馆:柜台、圆凳、后厨灶台;下方一间夜店酒吧:长吧台、卡座、发光舞池地板;",
  "街边散布:自动贩卖机、悬浮车停位、垃圾袋堆、蒸汽管道口、霓虹灯柱(纯图形无文字)、地面电缆。",
].join("");

// 各方向扩张的世界观内容(符合"越往外走世界观递进")
const EXPAND_CONTENT = {
  right: "本块是市中心以东的『工业区边缘』:高架管廊纵横、改装车库(切顶露出举升机与工具墙)、废料堆场、集装箱堆、变电站围栏(带豁口可进);霓虹渐稀、钠灯昏黄与市中心过渡。",
  left: "本块是市中心以西的『居住巷区』:高密度胶囊公寓(切顶露出成排铺位)、公共洗衣房、面摊巷、晾衣绳与杂物,巷道窄但连通。",
  up: "本块是市中心以北的『企业区』:一栋大型企业塔楼的裙楼(切顶露出前台大厅、格子办公区)、广场、安检闸口(开放豁口)、停机坪标线。",
  down: "本块是市中心以南的『黑市码头』:运河码头、驳船、集装箱黑市摊位(切顶棚架)、起重机基座、仓库(切顶露出货架)。",
};
const DIRV = { right: [1, 0], left: [-1, 0], up: [0, -1], down: [0, 1] };
const DIRCN = { right: "右(东)", left: "左(西)", up: "上(北)", down: "下(南)" };
// 新块中"已完成重叠带"位于哪一侧(= 来源块方向的反侧)
const BAND_SIDE = { right: "左侧", left: "右侧", up: "下侧", down: "上侧" };

// ============ apimart 工具(同 art.mjs 模式) ============
function curlJson(method, url, bodyObj, outDir) {
  const args = ["-sS", "--retry", "2", "-m", "300", "-X", method, url, "-H", `Authorization: Bearer ${KEY}`, "-H", "Content-Type: application/json"];
  if (bodyObj) { const tmp = join(outDir, "_payload.json"); writeFileSync(tmp, JSON.stringify(bodyObj)); args.push("--data", `@${tmp}`); }
  let last = "";
  for (let a = 1; a <= 4; a++) {
    const r = spawnSync("curl", args, { encoding: "utf8", maxBuffer: 1 << 28 });
    if (r.status === 0) { try { return JSON.parse(r.stdout); } catch { last = `非JSON:${(r.stdout || "").slice(0, 160)}`; } }
    else last = r.stderr || String(r.status);
    if (a < 4) sleepSync(3000);
  }
  throw new Error(`curl 失败: ${last}`);
}
function curlDownload(url, outFile) {
  for (let a = 1; a <= 4; a++) { const r = spawnSync("curl", ["-sS", "--retry", "3", "-m", "180", "-o", outFile, url], { encoding: "utf8" }); if (r.status === 0) return; if (a < 4) sleepSync(3000); }
  throw new Error("下载失败");
}
async function generate(prompt, imageUrls, outDir, tag) {
  const body = { model: MODEL, prompt, n: 1, size: "1:1", resolution: "2k", quality: "high" };
  if (imageUrls && imageUrls.length) body.image_urls = imageUrls;
  const submit = curlJson("POST", `${BASE}/images/generations`, body, outDir);
  const taskId = submit?.data?.[0]?.task_id;
  if (!taskId) throw new Error("无 task_id: " + JSON.stringify(submit).slice(0, 160));
  console.log(`[frameronin] ${tag} task=${taskId} 轮询…`);
  let url = null;
  for (let i = 0; i < 120; i++) {
    await sleep(5000);
    const q = curlJson("GET", `${BASE}/tasks/${taskId}`, null, outDir);
    const d = q?.data || {};
    if (d.status === "completed") { url = d?.result?.images?.[0]?.url?.[0]; break; }
    if (d.status === "failed") throw new Error("任务失败: " + JSON.stringify(d.error || d).slice(0, 160));
  }
  if (!url) throw new Error("轮询超时");
  const raw = join(outDir, `_${tag}_raw.png`);
  curlDownload(url, raw);
  return readFileSync(raw);
}

// ============ tiles 账本 ============
function loadTiles(runDir) {
  const p = join(runDir, "tiles.json");
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : { unit: null, tiles: [] };
}
function saveTiles(runDir, book) { writeFileSync(join(runDir, "tiles.json"), JSON.stringify(book, null, 2)); }
const tileFile = (runDir, x, y) => join(runDir, "tiles", `${x}_${y}.png`.replace(/-/g, "m"));

// ============ 拼接 ============
async function stitch(runDir) {
  const book = loadTiles(runDir);
  if (!book.tiles.length) throw new Error("无 tiles");
  const U = book.unit;
  const xs = book.tiles.map((t) => t.x), ys = book.tiles.map((t) => t.y);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const Wp = Math.round((Math.max(...xs) - minX + 1) * U), Hp = Math.round((Math.max(...ys) - minY + 1) * U);
  // 先画外圈后画中心?FrameRonin:后画的块重叠带已硬恢复=与先画的一致,顺序无所谓;按加入顺序画。
  const layers = [];
  for (const t of book.tiles) {
    layers.push({ input: readFileSync(tileFile(runDir, t.x, t.y)), left: Math.round((t.x - minX) * U), top: Math.round((t.y - minY) * U) });
  }
  const out = join(runDir, "stitched.png");
  await sharp({ create: { width: Wp, height: Hp, channels: 4, background: "#101018" } }).composite(layers).png().toFile(out);
  console.log(`[frameronin] 拼接 ${book.tiles.length} 块 -> ${out} (${Wp}×${Hp})`);
  return out;
}

// ============ 子命令 ============
async function cmdCenter(runDir) {
  mkdirSync(join(runDir, "tiles"), { recursive: true });
  const prompt = [STYLE, HARD, CENTER_CONTENT, NEG].join(" ");
  const buf = await generate(prompt, null, runDir, "center");
  const meta = await sharp(buf).metadata();
  const book = { unit: meta.width, tiles: [{ x: 0, y: 0 }] };
  await sharp(buf).png().toFile(tileFile(runDir, 0, 0));
  saveTiles(runDir, book);
  console.log(`[frameronin] ✓ 中心块完成 ${meta.width}×${meta.height} -> tiles/0_0.png`);
}

async function cmdExpand(runDir, dir, fromArg) {
  const book = loadTiles(runDir);
  if (!book.tiles.length) throw new Error("先跑 center");
  const U = book.unit;
  const [fx, fy] = fromArg ? fromArg.split(",").map(Number) : [book.tiles[0].x, book.tiles[0].y];
  const [dx, dy] = DIRV[dir];
  const nx = +(fx + dx * STEP).toFixed(4), ny = +(fy + dy * STEP).toFixed(4);
  if (book.tiles.some((t) => t.x === nx && t.y === ny)) throw new Error(`(${nx},${ny}) 已存在`);

  // 1) 造「续画画布」:中性底 + 所有相交已完成邻居的重叠像素贴到准确偏移(不透明;透明会被当留白)。
  let canvas = sharp({ create: { width: U, height: U, channels: 4, background: "#23232e" } }).png();
  const comps = [];
  for (const t of book.tiles) {
    const ox = Math.round((t.x - nx) * U), oy = Math.round((t.y - ny) * U);
    const ix0 = Math.max(0, ox), iy0 = Math.max(0, oy), ix1 = Math.min(U, ox + U), iy1 = Math.min(U, oy + U);
    if (ix1 <= ix0 || iy1 <= iy0) continue;
    const sub = await sharp(readFileSync(tileFile(runDir, t.x, t.y))).extract({ left: ix0 - ox, top: iy0 - oy, width: ix1 - ix0, height: iy1 - iy0 }).png().toBuffer();
    comps.push({ input: sub, left: ix0, top: iy0 });
  }
  if (!comps.length) throw new Error("目标块与任何已完成块不相交");
  const template = await canvas.composite(comps).png().toBuffer();
  writeFileSync(join(runDir, `_template_${dir}.png`), template);

  // 2) 续画提示词:已完成带不可改 + 向外世界观内容。
  const prompt = [
    STYLE, HARD,
    `【续画·最重要】提供的图片是一张未完成的地图画布:其${BAND_SIDE[dir]}一条已完成的真实地图带(来自相邻已完成地块),其余深灰色区域是待补的空白。`,
    `你必须:①把已完成带视为最终定稿,原样保留、一个像素都不要改动、不要重画;②从已完成带的边缘出发,向空白区域无缝续画——道路、人行道、管线、建筑在交界处自然延续,不得错位、不得留缝;③空白区域全部画满。`,
    `本块位于城市中心的${DIRCN[dir]}侧。${EXPAND_CONTENT[dir]}`,
    `已完成带里穿出画面的每一条街道,都必须在本块中继续延伸并融入本块路网;本块靠外的边缘也要留 1~2 条街道穿出画面(供继续扩张)。`,
    NEG,
  ].join(" ");
  const uri = `data:image/png;base64,${template.toString("base64")}`;
  let out = await generate(prompt, [uri], runDir, `expand_${dir}`);
  out = await sharp(out).resize(U, U, { fit: "fill" }).png().toBuffer();

  // 3) 逐字节硬恢复重叠带(必须是最后一步)。
  out = await sharp(out).composite(comps).png().toBuffer();
  await sharp(out).png().toFile(tileFile(runDir, nx, ny));
  book.tiles.push({ x: nx, y: ny });
  saveTiles(runDir, book);
  console.log(`[frameronin] ✓ 扩张完成 (${nx},${ny}) <- ${dir} of (${fx},${fy})`);
  await stitch(runDir);
}

// ============ CLI ============
const [cmd, runDir, a3, a4] = process.argv.slice(2);
if (!cmd || !runDir) { console.error("用法: frameronin.mjs <center|expand|stitch> <runDir> [dir] [fromX,fromY]"); process.exit(1); }
if (!KEY) { console.error("✗ 未设置 APIMART_API_KEY"); process.exit(1); }
mkdirSync(runDir, { recursive: true });
try {
  if (cmd === "center") await cmdCenter(runDir);
  else if (cmd === "expand") await cmdExpand(runDir, a3, a4);
  else if (cmd === "stitch") await stitch(runDir);
  else throw new Error("未知命令: " + cmd);
} catch (e) { console.error("✗ 失败:", e.message); process.exit(1); }
