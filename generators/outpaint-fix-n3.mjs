// 纯图像修复(无 API):用干净春景 N(_N2_raw)替换 N,只从中枢恢复下边缘;
// 并用春景 N 的左/右缘覆盖 NW 右缘、NE 左缘(清掉它们残留的 v1 雪、并对齐接缝)。重拼 v2。
//   node generators/outpaint-fix-n3.mjs
import { fileURLToPath } from "url";
import { dirname, join } from "path";
const __dirname = dirname(fileURLToPath(import.meta.url));
const { readFileSync } = await import("fs");
const sharp = (await import("sharp")).default;

const centerPath = "C:\\Users\\yiyin\\Downloads\\ChatGPT Image 2026年7月1日 17_34_16.png";
const DIR = "output/daguanyuan-9-apimart-v2";
const OVERLAP = 0.15, STEP = 1 - OVERLAP;
const CELLS = { C: { x: 0, y: 0 }, E: { x: STEP, y: 0 }, W: { x: -STEP, y: 0 }, N: { x: 0, y: -STEP }, S: { x: 0, y: STEP }, NW: { x: -STEP, y: -STEP }, NE: { x: STEP, y: -STEP }, SW: { x: -STEP, y: STEP }, SE: { x: STEP, y: STEP } };
const FILE = { E: "E_藕香榭.png", W: "W_秋爽斋.png", S: "S_稻香村.png", NW: "NW_潇湘馆.png", NE: "NE_蘅芜苑.png", SW: "SW_怡红院.png", SE: "SE_凤姐院.png" };

const centerBuf = await sharp(readFileSync(centerPath)).png().toBuffer();
const { width: W, height: H } = await sharp(centerBuf).metadata();
const owH = Math.round(OVERLAP * W), owV = Math.round(OVERLAP * H);
const R = (f) => sharp(readFileSync(join(DIR, "tiles", f))).resize(W, H, { fit: "fill" }).png().toBuffer();

const done = { C: centerBuf };
for (const [k, f] of Object.entries(FILE)) done[k] = await R(f);

// 1) 干净春景 N（raw），只恢复下边缘 = 中枢顶部 owV 行
const nRaw = await sharp(readFileSync(join(DIR, "_N2_raw.png"))).resize(W, H, { fit: "fill" }).png().toBuffer();
const cTop = await sharp(centerBuf).extract({ left: 0, top: 0, width: W, height: owV }).png().toBuffer();
const N = await sharp(nRaw).composite([{ input: cTop, left: 0, top: H - owV }]).png().toBuffer();
done.N = N;

// 2) 用春景 N 的左/右缘覆盖 NW 右缘、NE 左缘
const nLeft = await sharp(N).extract({ left: 0, top: 0, width: owH, height: H }).png().toBuffer();
const nRight = await sharp(N).extract({ left: W - owH, top: 0, width: owH, height: H }).png().toBuffer();
done.NW = await sharp(done.NW).composite([{ input: nLeft, left: W - owH, top: 0 }]).png().toBuffer();
done.NE = await sharp(done.NE).composite([{ input: nRight, left: 0, top: 0 }]).png().toBuffer();

// 保存修改的三格
await sharp(done.N).png().toFile(join(DIR, "tiles", "N_栊翠庵.png"));
await sharp(done.NW).png().toFile(join(DIR, "tiles", "NW_潇湘馆.png"));
await sharp(done.NE).png().toFile(join(DIR, "tiles", "NE_蘅芜苑.png"));

// 3) 重拼
const xs = Object.values(CELLS).map((c) => c.x), ys = Object.values(CELLS).map((c) => c.y);
const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs) + 1, maxY = Math.max(...ys) + 1;
const SWP = Math.round((maxX - minX) * W), SHP = Math.round((maxY - minY) * H);
const layers = ["C", "N", "S", "W", "E", "NW", "NE", "SW", "SE"].map((k) => ({ input: done[k], left: Math.round((CELLS[k].x - minX) * W), top: Math.round((CELLS[k].y - minY) * H) }));
await sharp({ create: { width: SWP, height: SHP, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png().toFile(join(DIR, "stitched-9.png"));
console.log(`[fix-n3] 纯图像修复完成(无 API)-> ${DIR}/stitched-9.png  (${SWP}×${SHP})`);
