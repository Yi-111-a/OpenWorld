// 一次性 Demo：用 Seedream 把一张地图向【右】外扩一格,并硬恢复重叠带保证接缝无缝,再拼成更大的图。
// 复用 FrameRonin/Demo 的 overlap 几何(右块左 15% = 中心图右 15%)。env 门控、不进 CI、不泄漏 key。
//   node generators/outpaint-demo.mjs "<中心图路径>" <outDir>
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, "../.env") });
const { readFileSync, mkdirSync } = await import("fs");
const sharp = (await import("sharp")).default;

const MODEL = process.env.IMAGE_GEN_MODEL;
const BASE = (process.env.IMAGE_GEN_BASE_URL || "").replace(/\/+$/, "");
const KEY = process.env.IMAGE_GEN_API_KEY || "";
const OVERLAP = 0.15;
const GEN_PX = 2048; // Seedream 要求 ≥1920²

const centerPath = process.argv[2];
const OUT = process.argv[3] || "output/outpaint-demo";
if (!centerPath) { console.error("用法: node generators/outpaint-demo.mjs <中心图> <outDir>"); process.exit(1); }
mkdirSync(OUT, { recursive: true });

async function arkMultiRef(prompt, images, sizePx) {
  const body = { model: MODEL, prompt, image: images.map((b) => `data:image/png;base64,${Buffer.from(b).toString("base64")}`), size: `${sizePx}x${sizePx}`, response_format: "b64_json", watermark: false, n: 1 };
  const res = await fetch(`${BASE}/images/generations`, { method: "POST", headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const item = Array.isArray(data?.data) ? data.data[0] : null;
  if (item?.b64_json) return Buffer.from(item.b64_json, "base64");
  if (item?.url) { const r = await fetch(item.url); return Buffer.from(await r.arrayBuffer()); }
  throw new Error("no image in response");
}

const centerPng = await sharp(readFileSync(centerPath)).png().toBuffer();
const meta = await sharp(centerPng).metadata();
const W = meta.width, H = meta.height;
const ow = Math.round(OVERLAP * W); // 右向:水平重叠像素
console.log(`[outpaint] 中心图 ${W}×${H},重叠 ${ow}px(${OVERLAP * 100}%)`);

// 中心图右 15% 竖条(= 右块左边缘应对齐的重叠带)
const rightStrip = await sharp(centerPng).extract({ left: W - ow, top: 0, width: ow, height: H }).png().toBuffer();

// 右块 overlap 模板:透明 W×H,把右竖条画在最左 15%,其余透明
const template = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite([{ input: rightStrip, left: 0, top: 0 }]).png().toBuffer();
await sharp(template).png().toFile(join(OUT, "right_overlap_template.png"));

const prompt = [
  "完全正俯视(90度俯角、正交投影)的高清2D像素游戏地图,是与参考图同一座宅院向【东】延续的一段。",
  "【最高优先级·接边无缝】参考图①是本块左边缘的重叠条(左侧约15%已画好、其余透明):画面左边缘必须与该重叠条【逐像素自然接续】——院墙、石板路、水渠、树木、屋舍在左边界处与已有像素对齐延续,不得错位、不得留白、不得在接缝处出现突变或黑边。",
  "【风格锁定】严格沿用参考图②(整张中心地图)的像素画风:同一套色板、同一像素颗粒大小、同一描边粗细、同一光照方向;青瓦白墙、灰砖院墙、朱漆廊柱与木窗棂、石板铺地、园中水渠与池塘、桃花/花圃/假山/林木。",
  "【建筑画法】所有建筑一律中国清代古典园林风格、完全去屋顶的俯视剖面(直接看到室内地面、家具、墙体轮廓),绝不画完整屋顶/瓦坡;不得出现日式神社元素。",
  "【内容·东侧为外围延伸,不要重复主宅】东侧是这座大宅【主轴向东的外围/附属区域】,绝对不要再画出与中心图相同的对称主厅大院或重复的中央庭院;应画:沿外墙向东的附属跨院、马厩/库房/仆役小院等次要院落,以及更大片的园林——成片花园、果林、竹林、较大的水塘/曲溪与临水亭榭、假山石景,间以少量小型厢房。整体比中心区更疏朗、以园林水景为主、建筑更少更小,像大宅东边延展出去的花园与杂务区,而非又一座完整宅邸。",
  "【硬约束】画面必须铺满整块、不得留白/透明/白底;不得出现任何人物/动物/文字/数字/UI/水印;不得出现棋盘状拼接或局部画风突变。整体氛围:红楼梦·大观园古典园林。",
].join(" ");

console.log("[outpaint] 调用 Seedream 生成东侧延续…");
const raw = await arkMultiRef(prompt, [template, centerPng], GEN_PX);
let rightTile = await sharp(raw).resize(W, H, { fit: "fill" }).png().toBuffer();
// 硬恢复重叠带:右块左 15% = 中心图右 15%(逐像素,接缝零误差)
rightTile = await sharp(rightTile).composite([{ input: rightStrip, left: 0, top: 0 }]).png().toBuffer();
await sharp(rightTile).png().toFile(join(OUT, "right_tile.png"));

// 拼接:宽 = W + (W-ow),中心在 (0,0),右块在 (W-ow,0)
const stitchW = W + (W - ow);
const stitched = await sharp({ create: { width: stitchW, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite([{ input: centerPng, left: 0, top: 0 }, { input: rightTile, left: W - ow, top: 0 }]).png().toBuffer();
await sharp(stitched).png().toFile(join(OUT, "stitched-right.png"));
console.log(`[outpaint] 完成 -> ${OUT}  (right_tile.png / stitched-right.png ${stitchW}×${H})`);
