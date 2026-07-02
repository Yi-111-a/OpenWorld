// generators/map/src/palette-quantizer.mjs
// WX-MAP-REQ-010 (地图出图后处理：跨瓦片调色板统一 — sharp 路径，依赖注入)
//
// 问题：每张瓦片各自独立生成，即便概念上应是同一种颜色（例如"草地绿"），实际采样出的
// RGB 值往往有细微差异。本模块先从（通常是"风格板"参考图或某张基准瓦片）提取一份
// 主导调色板，再把其余瓦片的每个像素捕捉（snap）到该调色板中最近的颜色，从而让所有
// 瓦片共享完全一致的一组颜色。
//
// sharp 通过依赖注入：`const sharp = deps.sharp || (await import("sharp")).default;`
// —— 与 overlap-template.mjs / pixel-normalizer.mjs 一致。

/**
 * 把单个 RGB 通道值粗量化到最近的 bucket 倍数（用于合并抗锯齿/压缩噪声造成的近重复色）。
 * @param {number} v 0-255
 * @param {number} bucket 桶宽，如 8
 * @returns {number} 量化后的通道值（仍在 0-255 范围内，四舍五入到最近的 bucket 倍数）
 */
function quantizeChannel(v, bucket) {
  const q = Math.round(v / bucket) * bucket;
  return q > 255 ? 255 : q < 0 ? 0 : q;
}

/**
 * 从图像中提取主导调色板。
 *
 * 流程：ensureAlpha().raw() 解码原始 RGBA → 按 sampleStep 网格采样（每 sampleStep 像素取 1 个，
 * 忽略行列间距外的像素，加速）→ 每个采样像素的 RGB 粗量化到 8 的倍数（合并近重复色）→
 * 用 Map 累计频次 → 按频次降序排序，取前 colors 个。
 *
 * 决定论 / 无随机：
 *   - 采样顺序固定为行主序（y 外层、x 内层）。
 *   - 频次相同时的 tiebreak：先按"首次出现顺序"（Map 插入序，等价于第一次被采样到的顺序）
 *     ——因为 Array.prototype.sort 在 Node 中是稳定排序，且我们从 Map（保留插入序）取出的
 *     初始数组已经是首次出现顺序，所以相同频次的条目会保持首次出现的相对顺序不变。
 *
 * @param {Buffer} imageBuffer  输入 PNG
 * @param {object} [opts]
 * @param {number} [opts.colors=48]      返回的调色板颜色数上限
 * @param {number} [opts.sampleStep=4]   采样步长（像素），越大越快但越粗略
 * @param {number} [opts.bucket=8]       粗量化桶宽——桶越大，相近色合并越多，越不容易被单一大面积
 *   材质（如整片草地的几十种近似绿色）挤占 top-K 名额、导致其他类别颜色（如红墙）完全挤不进调色板。
 * @param {{ sharp?: Function }} [opts.deps]
 * @returns {Promise<Array<[number,number,number]>>}  按频次降序的 [r,g,b] 数组
 */
export async function extractDominantPalette(imageBuffer, { colors = 48, sampleStep = 4, bucket = 8, deps = {} } = {}) {
  const sharp = deps.sharp || (await import("sharp")).default;

  const { data, info } = await sharp(imageBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;

  const freq = new Map(); // key: "r,g,b" (quantized) -> count；Map 保留首次插入顺序（决定论 tiebreak 依据）

  for (let y = 0; y < height; y += sampleStep) {
    for (let x = 0; x < width; x += sampleStep) {
      const idx = (y * width + x) * channels;
      const r = quantizeChannel(data[idx], bucket);
      const g = quantizeChannel(data[idx + 1], bucket);
      const b = quantizeChannel(data[idx + 2], bucket);
      const key = `${r},${g},${b}`;
      freq.set(key, (freq.get(key) || 0) + 1);
    }
  }

  // Map 迭代顺序 == 插入顺序（即首次出现顺序）。Array.sort 是稳定排序，
  // 所以频次相等的条目在排序后仍保持首次出现的相对顺序 —— 这就是我们的 tiebreak 规则。
  const entries = Array.from(freq.entries());
  entries.sort((a, b) => b[1] - a[1]);

  return entries.slice(0, colors).map(([key]) => {
    const [r, g, b] = key.split(",").map(Number);
    return [r, g, b];
  });
}

/**
 * 在粗化的颜色空间上为每个 bucket 中心预计算调色板中最近的颜色，构建查找表，
 * 用于加速逐像素捕捉（snap）。
 *
 * 优化说明：直接对每个像素做 O(palette.length) 的最近色搜索，在 2048×2048、48 色调色板下
 * 约 2 亿次操作，JS 中可能明显偏慢。做法：把 RGB 空间粗量化到每通道 `gridSteps`（默认 32）格，
 * 共 gridSteps^3 个 bucket 中心（默认 32768 个）；对每个 bucket 中心只做一次"最近调色板颜色"
 * 搜索并缓存结果（O(gridSteps^3 * palette.length) 预计算，一次性、与图像尺寸无关）；
 * 之后每个像素只需把其 RGB 量化到所在 bucket、查表即可（O(width*height) 摊销 O(1) 每像素）。
 *
 * @param {Array<[number,number,number]>} palette
 * @param {number} [gridSteps=32]  每通道的桶数（32 -> 32768 个 bucket 中心）
 * @returns {{ gridSteps:number, lut:Int32Array }}  lut[bucketIndex] = paletteIndex
 */
function buildSnapLookupTable(palette, gridSteps = 32) {
  const bucketSize = 256 / gridSteps;
  const total = gridSteps * gridSteps * gridSteps;
  const lut = new Int32Array(total);

  let bucketIdx = 0;
  for (let bi = 0; bi < gridSteps; bi += 1) {
    const cr = Math.min(255, Math.floor((bi + 0.5) * bucketSize));
    for (let bj = 0; bj < gridSteps; bj += 1) {
      const cg = Math.min(255, Math.floor((bj + 0.5) * bucketSize));
      for (let bk = 0; bk < gridSteps; bk += 1) {
        const cb = Math.min(255, Math.floor((bk + 0.5) * bucketSize));

        let bestIdx = 0;
        let bestDist = Infinity;
        for (let p = 0; p < palette.length; p += 1) {
          const [pr, pg, pb] = palette[p];
          const dr = cr - pr;
          const dg = cg - pg;
          const db = cb - pb;
          const dist = dr * dr + dg * dg + db * db;
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = p;
          }
        }
        lut[bucketIdx] = bestIdx;
        bucketIdx += 1;
      }
    }
  }

  return { gridSteps, lut };
}

/**
 * 把图像的每个像素 RGB 捕捉（snap）到给定调色板中最近的颜色（欧氏距离平方），alpha 不变。
 *
 * @param {Buffer} imageBuffer
 * @param {Array<[number,number,number]>} palette  非空
 * @param {{ deps?: { sharp?: Function } }} [opts]
 * @returns {Promise<Buffer>}  PNG，尺寸/通道与输入一致
 */
export async function snapToPalette(imageBuffer, palette, { deps = {} } = {}) {
  if (!Array.isArray(palette) || palette.length === 0) {
    throw new Error("snapToPalette: palette 不能为空");
  }

  const sharp = deps.sharp || (await import("sharp")).default;

  const { data, info } = await sharp(imageBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;

  const gridSteps = 32;
  const { lut } = buildSnapLookupTable(palette, gridSteps);
  const bucketSize = 256 / gridSteps;

  const out = Buffer.alloc(data.length);
  const pixels = width * height;
  for (let p = 0; p < pixels; p += 1) {
    const base = p * channels;
    const r = data[base];
    const g = data[base + 1];
    const b = data[base + 2];

    const bi = Math.min(gridSteps - 1, Math.floor(r / bucketSize));
    const bj = Math.min(gridSteps - 1, Math.floor(g / bucketSize));
    const bk = Math.min(gridSteps - 1, Math.floor(b / bucketSize));
    const bucketIdx = (bi * gridSteps + bj) * gridSteps + bk;
    const paletteIdx = lut[bucketIdx];
    const [pr, pg, pb] = palette[paletteIdx];

    out[base] = pr;
    out[base + 1] = pg;
    out[base + 2] = pb;
    // alpha（及任何额外通道，理论上 ensureAlpha 后恒为 4）原样保留。
    for (let k = 3; k < channels; k += 1) {
      out[base + k] = data[base + k];
    }
  }

  return sharp(out, { raw: { width, height, channels } }).png().toBuffer();
}

/**
 * 比较两组调色板的相似度：对 paletteA 中每个颜色，找到 paletteB 中最近颜色的欧氏距离
 * （非平方，即 sqrt(sum of squared channel diffs)），取平均值。
 *
 * 方向性说明（tiebreak / 对称性）：本函数按定义是**不对称**的——`paletteDistance(A,B)` 度量
 * "A 中每个颜色离 B 有多远"，与 `paletteDistance(B,A)` 未必相等（当 A、B 长度不同或分布不均时）。
 * 如需对称比较，调用方可自行取 `(paletteDistance(A,B) + paletteDistance(B,A)) / 2`。
 * 相同调色板（A===B 或逐色相同）distance 恒为 0；两组调色板色彩差异越大，distance 越大。
 *
 * @param {Array<[number,number,number]>} paletteA
 * @param {Array<[number,number,number]>} paletteB
 * @returns {number}  平均最近邻距离，A 或 B 为空时返回 0
 */
export function paletteDistance(paletteA, paletteB) {
  if (!Array.isArray(paletteA) || !Array.isArray(paletteB) || paletteA.length === 0 || paletteB.length === 0) {
    return 0;
  }

  let sum = 0;
  for (const [ar, ag, ab] of paletteA) {
    let best = Infinity;
    for (const [br, bg, bb] of paletteB) {
      const dr = ar - br;
      const dg = ag - bg;
      const db = ab - bb;
      const dist = dr * dr + dg * dg + db * db;
      if (dist < best) best = dist;
    }
    sum += Math.sqrt(best);
  }
  return sum / paletteA.length;
}
