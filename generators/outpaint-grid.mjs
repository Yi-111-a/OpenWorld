// 大观园九宫格 FrameRonin 外扩：以现有中心图(#1)+东侧园林图(#2)为已完成格，
// 其余 7 格按「由内向外(先四边后四角)」逐格 Seedream 外扩，带各院主题提示词，
// 多邻居 L 形重叠模板 + 硬恢复重叠带保证接缝无缝，最后拼成 3×3 大图。
// env 门控、不进 CI、不泄漏 key。
//   node generators/outpaint-grid.mjs [centerImg] [eastImg] [outDir]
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
const OVERLAP = 0.15, STEP = 1 - OVERLAP, GEN_PX = 2048;

const centerPath = process.argv[2] || "C:\\Users\\yiyin\\Downloads\\ChatGPT Image 2026年7月1日 17_34_16.png";
const eastPath = process.argv[3] || "output/outpaint-demo-v2/right_tile.png";
const OUT = process.argv[4] || "output/daguanyuan-9";
mkdirSync(join(OUT, "tiles"), { recursive: true });
mkdirSync(join(OUT, "templates"), { recursive: true });

// 单位=中心图像素尺寸；九格坐标（世界单位，1 格=1）：
const CELLS = {
  C: { x: 0, y: 0 }, E: { x: STEP, y: 0 }, W: { x: -STEP, y: 0 }, N: { x: 0, y: -STEP }, S: { x: 0, y: STEP },
  NW: { x: -STEP, y: -STEP }, NE: { x: STEP, y: -STEP }, SW: { x: -STEP, y: STEP }, SE: { x: STEP, y: STEP },
};
const DIR = { W: "west", N: "north", S: "south", NW: "northwest", NE: "northeast", SW: "southwest", SE: "southeast", E: "east", C: "center" };
const AREA = { C: "荣禧堂·贾母院", E: "藕香榭", W: "秋爽斋", N: "栊翠庵", S: "稻香村", NW: "潇湘馆", NE: "蘅芜苑", SW: "怡红院", SE: "凤姐院" };
const EDGE = { west: "右边缘", north: "下边缘", south: "上边缘", northwest: "右边缘与下边缘", northeast: "左边缘与下边缘", southwest: "上边缘与右边缘", southeast: "上边缘与左边缘" };
const CONTENT = {
  west: "西侧为『秋爽斋』——轩敞不隔断的大书房院落：梧桐与芭蕉、大理石大案+名人法帖+斗大汝窑菊+白玉比目磬，气象疏朗大气；周边少量厢房、以书房庭院为主。",
  north: "北侧为『栊翠庵』——园中佛庵：切顶露佛龛/蒲团/供桌/经案，十数株红梅如胭脂映雪、梅下古鼎烹雪；清冷孤绝、香炉与盆景假山石，绝不出现日式神社元素。",
  south: "南侧为『稻香村』——田园农舍：黄泥矮墙、稻茎为篱、数百株杏花如喷火蒸霞，菜畦/纺车/木榻纸窗，洗尽奢华、朴素清简。",
  northwest: "西北角为『潇湘馆』——江南竹院：千竿翠竹凤尾森森掩映，一明两暗小三间+曲折回廊，冷青斑竹、湘帘、窗下溪水。",
  northeast: "东北角为『蘅芜苑』——山石药苑：进门插天玲珑山石、四围石块爬满紫藤凌霄地锦，五间冰裂纹窗棂清厦、室内素净如雪洞，唯冷香。",
  southwest: "西南角为『怡红院』——最富丽的院落：朱红撞翠绿、垂花门楼、蕉棠两植(芭蕉+海棠)、穿衣镜、书画满室。",
  southeast: "东南角为『凤姐院·荣国府正院』——管家权力中心：账房/库房/来往回廊人气最旺、门前排队回事，算盘账册钱箱，富丽而务实。",
};
const ORDER = ["W", "N", "S", "NW", "NE", "SW", "SE"]; // C、E 已有

async function arkMultiRef(prompt, images, sizePx) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const body = { model: MODEL, prompt, image: images.map((b) => `data:image/png;base64,${Buffer.from(b).toString("base64")}`), size: `${sizePx}x${sizePx}`, response_format: "b64_json", watermark: false, n: 1 };
      const res = await fetch(`${BASE}/images/generations`, { method: "POST", headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 160)}`);
      const data = await res.json();
      const item = Array.isArray(data?.data) ? data.data[0] : null;
      if (item?.b64_json) return Buffer.from(item.b64_json, "base64");
      if (item?.url) { const r = await fetch(item.url); return Buffer.from(await r.arrayBuffer()); }
      throw new Error("no image in response");
    } catch (e) {
      if (attempt === 3) throw e;
      console.log(`   ↻ 重试(${attempt}/3): ${e.message}`);
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
}

const centerBuf = await sharp(readFileSync(centerPath)).png().toBuffer();
const meta = await sharp(centerBuf).metadata();
const W = meta.width, H = meta.height;
const eastBuf = await sharp(readFileSync(eastPath)).resize(W, H, { fit: "fill" }).png().toBuffer();
console.log(`[grid] 单位 ${W}×${H}，重叠 ${(OVERLAP * 100) | 0}%；已有 C(中枢)+E(藕香榭)`);

const done = { C: centerBuf, E: eastBuf };

function neighborsOf(key) {
  const t = CELLS[key];
  return Object.keys(done).filter((k) => {
    const n = CELLS[k];
    return n.x < t.x + 1 && n.x + 1 > t.x && n.y < t.y + 1 && n.y + 1 > t.y; // 单位 1×1 AABB 相交
  });
}

// 构建目标格的重叠模板 + 恢复用 composite 层（处理负偏移：裁出相交子区）。
async function buildTemplate(key) {
  const t = CELLS[key];
  const comps = [];
  for (const nk of neighborsOf(key)) {
    const n = CELLS[nk];
    const offX = Math.round((n.x - t.x) * W), offY = Math.round((n.y - t.y) * H);
    const ix0 = Math.max(0, offX), iy0 = Math.max(0, offY), ix1 = Math.min(W, offX + W), iy1 = Math.min(H, offY + H);
    if (ix1 <= ix0 || iy1 <= iy0) continue;
    const sub = await sharp(done[nk]).extract({ left: ix0 - offX, top: iy0 - offY, width: ix1 - ix0, height: iy1 - iy0 }).png().toBuffer();
    comps.push({ input: sub, left: ix0, top: iy0 });
  }
  const templateBuf = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(comps).png().toBuffer();
  return { templateBuf, comps };
}

function buildPrompt(dir) {
  const edge = EDGE[dir];
  return [
    "完全正俯视(90度俯角、正交投影)的高清2D像素游戏地图,是与参考图同一座大观园宅院相邻的一格。",
    `【最高优先级·接边无缝】参考图①是本块的重叠模板:不透明部分是相邻已完成地块的真实像素(位于本块的${edge}),透明部分才由你补画。本块${edge}必须与这些已有像素【逐像素自然接续】——院墙、石板路、水渠、树木、屋舍在这些边界处对齐延续,不得错位/留白/黑边/突变。`,
    "【风格锁定】严格沿用参考图②(中心大院)的像素画风:同一色板、同一像素颗粒、同一描边、同一光照方向;青瓦白墙灰砖、朱漆廊柱木窗棂、石板铺地、园中水渠池塘、桃花花圃假山林木。",
    "【建筑画法】一律中国清代古典园林、完全去屋顶的俯视剖面(直接看到室内地面/家具/墙体轮廓),绝不画完整屋顶瓦坡;不得出现日式神社元素。",
    CONTENT[dir],
    "【硬约束】画面必须铺满整块、不得留白/透明/白底;不得出现任何人物/动物/文字/数字/UI/水印;不得棋盘状拼接或局部画风突变。整体氛围:红楼梦·大观园古典园林。",
  ].join(" ");
}

let ok = 0, fb = 0;
for (const key of ORDER) {
  const dir = DIR[key];
  const { templateBuf, comps } = await buildTemplate(key);
  await sharp(templateBuf).png().toFile(join(OUT, "templates", `${key}_${dir}_template.png`));
  console.log(`[grid] ${key} ${AREA[key]}(${dir}) 邻居=${neighborsOf(key).join("+")} → 生成…`);
  let tile;
  try {
    const raw = await arkMultiRef(buildPrompt(dir), [templateBuf, centerBuf], GEN_PX);
    tile = await sharp(raw).resize(W, H, { fit: "fill" }).png().toBuffer();
    tile = await sharp(tile).composite(comps).png().toBuffer(); // 硬恢复重叠带
    ok++;
  } catch (e) {
    console.log(`   ✗ 失败,降级用模板: ${e.message}`);
    tile = templateBuf; fb++;
  }
  done[key] = tile;
  await sharp(tile).png().toFile(join(OUT, "tiles", `${key}_${AREA[key]}.png`));
}

// 拼接 3×3
const xs = Object.values(CELLS).map((c) => c.x), ys = Object.values(CELLS).map((c) => c.y);
const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs) + 1, maxY = Math.max(...ys) + 1;
const SW_PX = Math.round((maxX - minX) * W), SH_PX = Math.round((maxY - minY) * H);
const order = ["C", "N", "S", "W", "E", "NW", "NE", "SW", "SE"];
const layers = order.filter((k) => done[k]).map((k) => ({ input: done[k], left: Math.round((CELLS[k].x - minX) * W), top: Math.round((CELLS[k].y - minY) * H) }));
await sharp({ create: { width: SW_PX, height: SH_PX, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png().toFile(join(OUT, "stitched-9.png"));
console.log(`[grid] 完成 ${ok} 生成 / ${fb} 降级 -> ${OUT}/stitched-9.png (${SW_PX}×${SH_PX})`);
