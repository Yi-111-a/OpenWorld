// 大观园九宫格 · apimart(gpt-image-2) 无屋顶版重建。
// 已完成格:C=中枢图, E=东侧 v2(藕香榭)。其余 7 格(西/北/南 + 四角)逐格异步外扩:
//   参考图=中枢图(锁画风) + 各院主题提示词(去屋顶·最高优先级 + 接边 + 反重复) → 生成 → resize → 硬恢复重叠带。
// 接缝由「硬恢复重叠带」保证(不靠模型)。curl 走本机代理;异步 submit→poll→download。
//   node generators/outpaint-grid-apimart.mjs [centerImg] [eastImg] [outDir]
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

const centerPath = process.argv[2] || "C:\\Users\\yiyin\\Downloads\\ChatGPT Image 2026年7月1日 17_34_16.png";
const eastPath = process.argv[3] || "output/apimart-test-v2/east.png";
const OUT = process.argv[4] || "output/daguanyuan-9-apimart";
mkdirSync(join(OUT, "tiles"), { recursive: true });
const OVERLAP = 0.15, STEP = 1 - OVERLAP, SIZE = "1:1", RESOLUTION = "2k", QUALITY = "medium";

const CELLS = { C: { x: 0, y: 0 }, E: { x: STEP, y: 0 }, W: { x: -STEP, y: 0 }, N: { x: 0, y: -STEP }, S: { x: 0, y: STEP }, NW: { x: -STEP, y: -STEP }, NE: { x: STEP, y: -STEP }, SW: { x: -STEP, y: STEP }, SE: { x: STEP, y: STEP } };
const AREA = { C: "荣禧堂·贾母院", E: "藕香榭", W: "秋爽斋", N: "栊翠庵", S: "稻香村", NW: "潇湘馆", NE: "蘅芜苑", SW: "怡红院", SE: "凤姐院" };
const DIRCN = { W: "西", N: "北", S: "南", NW: "西北", NE: "东北", SW: "西南", SE: "东南" };
const EDGE = { W: "右边缘", N: "下边缘", S: "上边缘", NW: "右边缘与下边缘", NE: "左边缘与下边缘", SW: "上边缘与右边缘", SE: "上边缘与左边缘" };
const CONTENT = {
  W: "本格为『秋爽斋』——轩敞不隔断的大书房院落:梧桐与芭蕉、大理石大案+名人法帖+斗大汝窑菊+白玉比目磬,气象疏朗大气;周边少量厢房、以书房庭院为主。",
  N: "本格为『栊翠庵』——园中佛庵:切顶露佛龛/蒲团/供桌/经案,十数株红梅如胭脂映雪、梅下古鼎烹雪;清冷孤绝、香炉与盆景假山石,绝不出现日式神社元素。",
  S: "本格为『稻香村』——田园农舍:黄泥矮墙、稻茎为篱、数百株杏花如喷火蒸霞,菜畦/纺车/木榻纸窗,洗尽奢华、朴素清简。",
  NW: "本格为『潇湘馆』——江南竹院:千竿翠竹凤尾森森掩映,一明两暗小三间+曲折回廊,冷青斑竹、湘帘、窗下溪水。",
  NE: "本格为『蘅芜苑』——山石药苑:进门插天玲珑山石、四围石块爬满紫藤凌霄地锦,五间冰裂纹窗棂清厦、室内素净如雪洞,唯冷香。",
  SW: "本格为『怡红院』——最富丽的院落:朱红撞翠绿、垂花门楼、蕉棠两植(芭蕉+海棠)、穿衣镜、书画满室。",
  SE: "本格为『凤姐院·荣国府正院』——管家权力中心:账房/库房/来往回廊人气最旺、门前排队回事,算盘账册钱箱,富丽而务实。",
};
const ORDER = ["W", "N", "S", "NW", "NE", "SW", "SE"];

// —— curl(带重试) ——
const sleepSync = (ms) => spawnSync(process.execPath, ["-e", `setTimeout(()=>{}, ${ms})`]);
function curlJson(method, url, bodyObj) {
  const args = ["-sS", "--retry", "2", "-m", "300", "-X", method, url, "-H", `Authorization: Bearer ${KEY}`, "-H", "Content-Type: application/json"];
  if (bodyObj) { const tmp = join(OUT, "_payload.json"); writeFileSync(tmp, JSON.stringify(bodyObj)); args.push("--data", `@${tmp}`); }
  let last = "";
  for (let a = 1; a <= 4; a++) {
    const r = spawnSync("curl", args, { encoding: "utf8", maxBuffer: 1 << 28 });
    if (r.status === 0) { try { return JSON.parse(r.stdout); } catch { last = `非JSON:${(r.stdout || "").slice(0, 160)}`; } } else last = r.stderr || String(r.status);
    if (a < 4) sleepSync(3000);
  }
  throw new Error(`curl 失败: ${last}`);
}
function curlDownload(url, outFile) {
  for (let a = 1; a <= 4; a++) { const r = spawnSync("curl", ["-sS", "--retry", "3", "-m", "180", "-o", outFile, url], { encoding: "utf8" }); if (r.status === 0) return; if (a < 4) sleepSync(3000); }
  throw new Error("下载失败");
}
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

const centerBuf = await sharp(readFileSync(centerPath)).png().toBuffer();
const meta = await sharp(centerBuf).metadata();
const W = meta.width, H = meta.height;
const eastBuf = await sharp(readFileSync(eastPath)).resize(W, H, { fit: "fill" }).png().toBuffer();
const centerDataUri = `data:image/png;base64,${centerBuf.toString("base64")}`;
console.log(`[grid-apimart] 单位 ${W}×${H}；已有 C+E;待出 ${ORDER.length} 格`);

const done = { C: centerBuf, E: eastBuf };
function neighborsOf(key) { const t = CELLS[key]; return Object.keys(done).filter((k) => { const n = CELLS[k]; return n.x < t.x + 1 && n.x + 1 > t.x && n.y < t.y + 1 && n.y + 1 > t.y; }); }
async function buildComps(key) {
  const t = CELLS[key]; const comps = [];
  for (const nk of neighborsOf(key)) {
    const n = CELLS[nk];
    const offX = Math.round((n.x - t.x) * W), offY = Math.round((n.y - t.y) * H);
    const ix0 = Math.max(0, offX), iy0 = Math.max(0, offY), ix1 = Math.min(W, offX + W), iy1 = Math.min(H, offY + H);
    if (ix1 <= ix0 || iy1 <= iy0) continue;
    const sub = await sharp(done[nk]).extract({ left: ix0 - offX, top: iy0 - offY, width: ix1 - ix0, height: iy1 - iy0 }).png().toBuffer();
    comps.push({ input: sub, left: ix0, top: iy0 });
  }
  return comps;
}
function buildPrompt(key) {
  return [
    `参考图是《红楼梦》大观园的一处院落(正俯视像素地图),仅用于锁定画风与配色。请生成大观园中【${DIRCN[key]}侧】相邻的一块方形地图。`,
    "【最高优先级·不可违反·去屋顶】每栋建筑都必须完全去屋顶、作俯视剖面:从正上方直接看到室内地面/家具/墙体轮廓,绝不画完整屋顶/瓦坡/屋脊/茅草——这不是史黛露谷式(外观有顶、进入才见内部)的画法;即使佛庵、农舍也一律切顶,与参考图完全一致。",
    `【接边无缝】本块的${EDGE[key]}必须与相邻已完成地块自然接续:院墙、石板路、水渠、树木在这些边界对齐延续,不得错位/留白/突变。`,
    "【严禁重复】接边后必须立即过渡到本格自己的新内容,绝不镜像/复制参考图或邻块的边缘结构,不得出现与之平行重复的竖向夹道或重复院墙。",
    "【视角/风格】完全正俯视(90度正交投影);沿用参考图的像素画风、色板、像素颗粒、描边与光照。",
    CONTENT[key],
    "【硬约束】画面铺满整块、不留白;不得出现人物/动物/文字/数字/UI/水印。整体氛围:红楼梦·大观园古典园林。",
  ].join(" ");
}

let ok = 0, fb = 0;
for (const key of ORDER) {
  const comps = await buildComps(key);
  console.log(`[grid-apimart] ${key} ${AREA[key]}(${DIRCN[key]}) 邻居=${neighborsOf(key).join("+")} → 提交…`);
  let tile = null;
  try {
    const submit = curlJson("POST", `${BASE}/images/generations`, { model: MODEL, prompt: buildPrompt(key), n: 1, size: SIZE, resolution: RESOLUTION, quality: QUALITY, image_urls: [centerDataUri] });
    const taskId = submit?.data?.[0]?.task_id;
    if (!taskId) throw new Error("无 task_id: " + JSON.stringify(submit).slice(0, 160));
    let url = null;
    for (let i = 0; i < 120; i++) {
      await sleep(5000);
      const q = curlJson("GET", `${BASE}/tasks/${taskId}`); const d = q?.data || {};
      if (d.status === "completed") { url = d?.result?.images?.[0]?.url?.[0]; break; }
      if (d.status === "failed") throw new Error("任务失败: " + JSON.stringify(d.error || d).slice(0, 160));
    }
    if (!url) throw new Error("轮询超时");
    const rawFile = join(OUT, `_${key}_raw.png`);
    curlDownload(url, rawFile);
    tile = await sharp(readFileSync(rawFile)).resize(W, H, { fit: "fill" }).png().toBuffer();
    tile = await sharp(tile).composite(comps).png().toBuffer(); // 硬恢复重叠带
    ok++;
    console.log(`   ✓ ${key} 完成`);
  } catch (e) {
    console.log(`   ✗ ${key} 失败,降级用重叠模板: ${e.message}`);
    tile = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(comps).png().toBuffer();
    fb++;
  }
  done[key] = tile;
  await sharp(tile).png().toFile(join(OUT, "tiles", `${key}_${AREA[key]}.png`));
}

// 拼接 3×3
const xs = Object.values(CELLS).map((c) => c.x), ys = Object.values(CELLS).map((c) => c.y);
const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs) + 1, maxY = Math.max(...ys) + 1;
const SWP = Math.round((maxX - minX) * W), SHP = Math.round((maxY - minY) * H);
const drawOrder = ["C", "N", "S", "W", "E", "NW", "NE", "SW", "SE"];
const layers = drawOrder.filter((k) => done[k]).map((k) => ({ input: done[k], left: Math.round((CELLS[k].x - minX) * W), top: Math.round((CELLS[k].y - minY) * H) }));
await sharp({ create: { width: SWP, height: SHP, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png().toFile(join(OUT, "stitched-9.png"));
console.log(`[grid-apimart] 完成 ${ok} 生成 / ${fb} 降级 -> ${OUT}/stitched-9.png (${SWP}×${SHP})`);
