// 修两格:N(栊翠庵)去雪；SE(凤姐院)方案A——把 E(水景)+S(田园)作参考 + 过渡提示。
// 其余 7 格从 output/daguanyuan-9-apimart/tiles 复用,重出后重拼到 -v2。
//   node generators/outpaint-fix-n-se.mjs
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
if (!KEY) { console.error("✗ 未设置 APIMART_API_KEY"); process.exit(1); }

const centerPath = "C:\\Users\\yiyin\\Downloads\\ChatGPT Image 2026年7月1日 17_34_16.png";
const SRC = "output/daguanyuan-9-apimart";      // 复用其余 7 格
const OUT = "output/daguanyuan-9-apimart-v2";
mkdirSync(join(OUT, "tiles"), { recursive: true });
const OVERLAP = 0.15, STEP = 1 - OVERLAP, SIZE = "1:1", RESOLUTION = "2k", QUALITY = "medium";
const CELLS = { C: { x: 0, y: 0 }, E: { x: STEP, y: 0 }, W: { x: -STEP, y: 0 }, N: { x: 0, y: -STEP }, S: { x: 0, y: STEP }, NW: { x: -STEP, y: -STEP }, NE: { x: STEP, y: -STEP }, SW: { x: -STEP, y: STEP }, SE: { x: STEP, y: STEP } };

const sleepSync = (ms) => spawnSync(process.execPath, ["-e", `setTimeout(()=>{}, ${ms})`]);
function curlJson(method, url, bodyObj) {
  const args = ["-sS", "--retry", "2", "-m", "300", "-X", method, url, "-H", `Authorization: Bearer ${KEY}`, "-H", "Content-Type: application/json"];
  if (bodyObj) { const tmp = join(OUT, "_payload.json"); writeFileSync(tmp, JSON.stringify(bodyObj)); args.push("--data", `@${tmp}`); }
  let last = "";
  for (let a = 1; a <= 4; a++) { const r = spawnSync("curl", args, { encoding: "utf8", maxBuffer: 1 << 28 }); if (r.status === 0) { try { return JSON.parse(r.stdout); } catch { last = (r.stdout || "").slice(0, 160); } } else last = r.stderr || String(r.status); if (a < 4) sleepSync(3000); }
  throw new Error("curl 失败: " + last);
}
function curlDownload(url, outFile) { for (let a = 1; a <= 4; a++) { const r = spawnSync("curl", ["-sS", "--retry", "3", "-m", "180", "-o", outFile, url], { encoding: "utf8" }); if (r.status === 0) return; if (a < 4) sleepSync(3000); } throw new Error("下载失败"); }
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const dataUri = (buf) => `data:image/png;base64,${buf.toString("base64")}`;

const centerBuf = await sharp(readFileSync(centerPath)).png().toBuffer();
const { width: W, height: H } = await sharp(centerBuf).metadata();
const load = (f) => sharp(readFileSync(join(SRC, "tiles", f))).resize(W, H, { fit: "fill" }).png().toBuffer();
const done = {
  C: centerBuf,
  E: await sharp(readFileSync("output/apimart-test-v2/east.png")).resize(W, H, { fit: "fill" }).png().toBuffer(),
  W: await load("W_秋爽斋.png"), S: await load("S_稻香村.png"),
  NW: await load("NW_潇湘馆.png"), NE: await load("NE_蘅芜苑.png"), SW: await load("SW_怡红院.png"),
};

function neighborsOf(key) { const t = CELLS[key]; return Object.keys(done).filter((k) => { const n = CELLS[k]; return n.x < t.x + 1 && n.x + 1 > t.x && n.y < t.y + 1 && n.y + 1 > t.y; }); }
async function buildComps(key) {
  const t = CELLS[key]; const comps = [];
  for (const nk of neighborsOf(key)) { const n = CELLS[nk]; const offX = Math.round((n.x - t.x) * W), offY = Math.round((n.y - t.y) * H); const ix0 = Math.max(0, offX), iy0 = Math.max(0, offY), ix1 = Math.min(W, offX + W), iy1 = Math.min(H, offY + H); if (ix1 <= ix0 || iy1 <= iy0) continue; const sub = await sharp(done[nk]).extract({ left: ix0 - offX, top: iy0 - offY, width: ix1 - ix0, height: iy1 - iy0 }).png().toBuffer(); comps.push({ input: sub, left: ix0, top: iy0 }); }
  return comps;
}
async function genTile(key, prompt, refBufs) {
  const submit = curlJson("POST", `${BASE}/images/generations`, { model: MODEL, prompt, n: 1, size: SIZE, resolution: RESOLUTION, quality: QUALITY, image_urls: refBufs.map(dataUri) });
  const taskId = submit?.data?.[0]?.task_id; if (!taskId) throw new Error("无 task_id");
  console.log(`   task=${taskId}`);
  let url = null;
  for (let i = 0; i < 120; i++) { await sleep(5000); const q = curlJson("GET", `${BASE}/tasks/${taskId}`); const d = q?.data || {}; if (d.status === "completed") { url = d?.result?.images?.[0]?.url?.[0]; break; } if (d.status === "failed") throw new Error("任务失败:" + JSON.stringify(d.error || d).slice(0, 160)); }
  if (!url) throw new Error("轮询超时");
  const raw = join(OUT, `_${key}_raw.png`); curlDownload(url, raw);
  let tile = await sharp(readFileSync(raw)).resize(W, H, { fit: "fill" }).png().toBuffer();
  tile = await sharp(tile).composite(await buildComps(key)).png().toBuffer();
  return tile;
}

const NOROOF = "【最高优先级·不可违反·去屋顶】每栋建筑都必须完全去屋顶、作俯视剖面:从正上方直接看到室内地面/家具/墙体轮廓,绝不画完整屋顶/瓦坡/屋脊/茅草——这不是史黛露谷式(外观有顶、进入才见内部)的画法;即使佛庵、农舍也一律切顶,与参考图一致。";
const VIEW = "【视角/风格】完全正俯视(90度正交投影);沿用参考图的像素画风、色板、像素颗粒、描边与光照。";
const HARD = "【硬约束】画面铺满整块、不留白;不得出现人物/动物/文字/数字/UI/水印。整体氛围:红楼梦·大观园古典园林。";

// —— N:栊翠庵(去雪) ——
const promptN = [
  "参考图是《红楼梦》大观园的一处院落(正俯视像素地图),仅用于锁定画风与配色。请生成大观园中【北侧】相邻的一块方形地图。",
  NOROOF,
  "【接边无缝】本块的下边缘必须与相邻已完成地块自然接续:院墙、石板路、水渠、树木在下边界对齐延续,不得错位/留白/突变。",
  "【严禁重复】接边后立即过渡到本格自己的新内容,绝不镜像/复制参考图的边缘结构,不得出现平行重复的夹道或院墙。",
  VIEW,
  "本格为『栊翠庵』——大观园中的佛庵:切顶露佛龛/蒲团/供桌/经案与院中香炉;庵前庭院种数株红梅与桃花(只画粉红、朱红花朵),配盆景、假山石、青石板地与绿意。",
  "【严禁冬景·重要】本格为春夏时节,地面为青石板/泥土/草地绿意,绝对不要出现积雪、白雪覆盖、雪地、结冰、冬季萧瑟——与其余各格同季;红梅只画粉红/朱红花朵,绝不用白雪衬托。不得出现日式神社元素。",
  HARD,
].join(" ");

// —— SE:凤姐院(方案A:E+S 作参考) ——
const promptSE = [
  "参考图①是中枢院落(锁画风);参考图②是本格【上方】紧邻的荷塘水景;参考图③是本格【左侧】紧邻的田园菜圃。请生成大观园【东南角】相邻的一块方形地图。",
  NOROOF,
  "【接边无缝·重要】本格上边缘必须自然承接参考图②的荷塘水景:上侧先画临水回廊/水榭/小码头/石驳岸承接水面,绝不让院墙硬怼进水里;本格左边缘必须自然承接参考图③的田园菜圃:左侧先画篱笆/菜畦/杂务小院过渡,再往内才是正院。",
  "本格为『凤姐院·荣国府正院』——管家权力中心:多进院落,账房(算盘、账册、钱箱)、库房(排列的箱笼货架)、来往回廊、门前排队回事的杂役区,富丽而务实。",
  "【严禁重复】接边后过渡到本格自己的新内容,绝不镜像/复制中枢的对称大院或邻块边缘结构。",
  VIEW, HARD,
].join(" ");

console.log("[fix] 重出 N(栊翠庵·去雪)…");
done.N = await genTile("N", promptN, [centerBuf]);
await sharp(done.N).png().toFile(join(OUT, "tiles", "N_栊翠庵.png"));
console.log("   ✓ N 完成");

console.log("[fix] 重出 SE(凤姐院·方案A)…");
done.SE = await genTile("SE", promptSE, [centerBuf, done.E, done.S]);
await sharp(done.SE).png().toFile(join(OUT, "tiles", "SE_凤姐院.png"));
console.log("   ✓ SE 完成");

// 复制其余 7 格到 v2/tiles(留档)
const KEEP = { C: "C_中枢.png", E: "E_藕香榭.png", W: "W_秋爽斋.png", S: "S_稻香村.png", NW: "NW_潇湘馆.png", NE: "NE_蘅芜苑.png", SW: "SW_怡红院.png" };
for (const [k, f] of Object.entries(KEEP)) await sharp(done[k]).png().toFile(join(OUT, "tiles", f));

// 重拼
const xs = Object.values(CELLS).map((c) => c.x), ys = Object.values(CELLS).map((c) => c.y);
const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs) + 1, maxY = Math.max(...ys) + 1;
const SWP = Math.round((maxX - minX) * W), SHP = Math.round((maxY - minY) * H);
const drawOrder = ["C", "N", "S", "W", "E", "NW", "NE", "SW", "SE"];
const layers = drawOrder.map((k) => ({ input: done[k], left: Math.round((CELLS[k].x - minX) * W), top: Math.round((CELLS[k].y - minY) * H) }));
await sharp({ create: { width: SWP, height: SHP, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png().toFile(join(OUT, "stitched-9.png"));
console.log(`[fix] 完成 -> ${OUT}/stitched-9.png (${SWP}×${SHP})`);
