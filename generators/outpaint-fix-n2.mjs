// 只重出 N(栊翠庵)——更强的「全图春日无雪」约束,压住左半的雪中梅林。其余 8 格复用 v2,重拼 v2。
//   node generators/outpaint-fix-n2.mjs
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

const centerPath = "C:\\Users\\yiyin\\Downloads\\ChatGPT Image 2026年7月1日 17_34_16.png";
const DIR = "output/daguanyuan-9-apimart-v2";
mkdirSync(join(DIR, "tiles"), { recursive: true });
const OVERLAP = 0.15, STEP = 1 - OVERLAP, SIZE = "1:1", RESOLUTION = "2k", QUALITY = "medium";
const CELLS = { C: { x: 0, y: 0 }, E: { x: STEP, y: 0 }, W: { x: -STEP, y: 0 }, N: { x: 0, y: -STEP }, S: { x: 0, y: STEP }, NW: { x: -STEP, y: -STEP }, NE: { x: STEP, y: -STEP }, SW: { x: -STEP, y: STEP }, SE: { x: STEP, y: STEP } };
const FILE = { C: "C_中枢.png", E: "E_藕香榭.png", W: "W_秋爽斋.png", S: "S_稻香村.png", NW: "NW_潇湘馆.png", NE: "NE_蘅芜苑.png", SW: "SW_怡红院.png", SE: "SE_凤姐院.png" };

const sleepSync = (ms) => spawnSync(process.execPath, ["-e", `setTimeout(()=>{}, ${ms})`]);
function curlJson(method, url, bodyObj) { const args = ["-sS", "--retry", "2", "-m", "300", "-X", method, url, "-H", `Authorization: Bearer ${KEY}`, "-H", "Content-Type: application/json"]; if (bodyObj) { const t = join(DIR, "_payload.json"); writeFileSync(t, JSON.stringify(bodyObj)); args.push("--data", `@${t}`); } let last = ""; for (let a = 1; a <= 4; a++) { const r = spawnSync("curl", args, { encoding: "utf8", maxBuffer: 1 << 28 }); if (r.status === 0) { try { return JSON.parse(r.stdout); } catch { last = (r.stdout || "").slice(0, 160); } } else last = r.stderr || String(r.status); if (a < 4) sleepSync(3000); } throw new Error("curl:" + last); }
function curlDownload(url, out) { for (let a = 1; a <= 4; a++) { const r = spawnSync("curl", ["-sS", "--retry", "3", "-m", "180", "-o", out, url], { encoding: "utf8" }); if (r.status === 0) return; if (a < 4) sleepSync(3000); } throw new Error("下载失败"); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const centerBuf = await sharp(readFileSync(centerPath)).png().toBuffer();
const { width: W, height: H } = await sharp(centerBuf).metadata();
const done = {};
for (const [k, f] of Object.entries(FILE)) done[k] = await sharp(readFileSync(join(DIR, "tiles", f))).resize(W, H, { fit: "fill" }).png().toBuffer();
done.C = centerBuf;

function neighborsOf(key) { const t = CELLS[key]; return Object.keys(done).filter((k) => k !== key && CELLS[k].x < t.x + 1 && CELLS[k].x + 1 > t.x && CELLS[k].y < t.y + 1 && CELLS[k].y + 1 > t.y); }
async function buildComps(key) { const t = CELLS[key]; const c = []; for (const nk of neighborsOf(key)) { const n = CELLS[nk]; const ox = Math.round((n.x - t.x) * W), oy = Math.round((n.y - t.y) * H); const ix0 = Math.max(0, ox), iy0 = Math.max(0, oy), ix1 = Math.min(W, ox + W), iy1 = Math.min(H, oy + H); if (ix1 <= ix0 || iy1 <= iy0) continue; const sub = await sharp(done[nk]).extract({ left: ix0 - ox, top: iy0 - oy, width: ix1 - ix0, height: iy1 - iy0 }).png().toBuffer(); c.push({ input: sub, left: ix0, top: iy0 }); } return c; }

const NOROOF = "【最高优先级·去屋顶】每栋建筑完全去屋顶、俯视剖面:直接看到室内地面/家具/墙体,绝不画屋顶/瓦坡/屋脊/茅草;即使佛庵也切顶,与参考图一致。";
const prompt = [
  "参考图是《红楼梦》大观园的一处【春日】院落(正俯视像素地图),用于锁定画风、配色与季节。请生成大观园【北侧】相邻的一块方形地图。",
  "【最高优先级·不可违反·全图春日无雪】整幅画面每一处——左半、右半、四角、边缘——都必须是温暖春日:所有树木一律满树绿叶,桃/李/红梅只开粉红或朱红花朵;地面为青石板、泥土与绿草。严禁出现任何:白色积雪、雪堆、雪地、白霜、飘落的雪花、结冰、灰白枯枝、被白色覆盖的树,以及任何冬季萧瑟色调——画面中不允许出现哪怕一处雪或白霜;季节与地面植被必须与参考图(春夏)完全一致。",
  NOROOF,
  "【接边无缝】本块下边缘必须与相邻已完成地块自然接续,不得错位/留白/突变。",
  "【严禁重复】接边后过渡到本格新内容,不镜像/复制参考图或邻块的边缘结构。",
  "【视角/风格】完全正俯视(90度正交);沿用参考图的像素画风、色板、像素颗粒、描边与光照。",
  "本格为『栊翠庵』——园中佛庵:切顶露佛龛/蒲团/供桌/经案与院中香炉;庭前数株桃李与红梅【春日盛开·满树绿叶配粉红朱红花】,配盆景、假山石、青石板地与绿意庭院。不得出现日式神社元素。",
  "【硬约束】铺满整块、不留白;无人物/动物/文字/数字/UI/水印。整体氛围:红楼梦·大观园古典园林(春景)。",
].join(" ");

console.log("[fix-n2] 重出 N(全图春日无雪)…");
const submit = curlJson("POST", `${BASE}/images/generations`, { model: MODEL, prompt, n: 1, size: SIZE, resolution: RESOLUTION, quality: QUALITY, image_urls: [`data:image/png;base64,${centerBuf.toString("base64")}`] });
const taskId = submit?.data?.[0]?.task_id; if (!taskId) { console.error("无 task_id", JSON.stringify(submit).slice(0, 200)); process.exit(1); }
console.log("   task=" + taskId);
let url = null;
for (let i = 0; i < 120; i++) { await sleep(5000); const q = curlJson("GET", `${BASE}/tasks/${taskId}`); const d = q?.data || {}; if (d.status === "completed") { url = d?.result?.images?.[0]?.url?.[0]; break; } if (d.status === "failed") { console.error("任务失败", JSON.stringify(d.error || d).slice(0, 200)); process.exit(1); } }
if (!url) { console.error("轮询超时"); process.exit(1); }
const raw = join(DIR, "_N2_raw.png"); curlDownload(url, raw);
let N = await sharp(readFileSync(raw)).resize(W, H, { fit: "fill" }).png().toBuffer();
N = await sharp(N).composite(await buildComps("N")).png().toBuffer();
done.N = N;
await sharp(N).png().toFile(join(DIR, "tiles", "N_栊翠庵.png"));
console.log("   ✓ N 完成");

// 重拼
const xs = Object.values(CELLS).map((c) => c.x), ys = Object.values(CELLS).map((c) => c.y);
const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs) + 1, maxY = Math.max(...ys) + 1;
const SWP = Math.round((maxX - minX) * W), SHP = Math.round((maxY - minY) * H);
const layers = ["C", "N", "S", "W", "E", "NW", "NE", "SW", "SE"].map((k) => ({ input: done[k], left: Math.round((CELLS[k].x - minX) * W), top: Math.round((CELLS[k].y - minY) * H) }));
await sharp({ create: { width: SWP, height: SHP, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png().toFile(join(DIR, "stitched-9.png"));
console.log(`[fix-n2] 完成 -> ${DIR}/stitched-9.png`);
