// generators/map/src/visual-quality-review.mjs
// WX-GEN-REQ-015 — 纯代码（无视觉模型）像素级出图质量评分：抓"假纹理"（随机噪点）vs 真像素画（色块聚簇）。
//
// 背景（真实故障案例）：让出图 AI"加地面纹理、别太平"，AI 用了逐像素随机抖动（椒盐噪点/电视雪花）
// 来"造纹理"——这种噪点会通过朴素的"不同颜色数"检查（颜色确实多！），但完全不像真像素画
// （真像素画每种材质是 2~4 阶色块的成簇色块 + 大片同色连续游程，例如 Stardew Valley 的草地是
// 几撮色块状的深浅草丛，不是逐像素撒盐）。本模块提供纯确定性像素级启发式，在生成管线里
// "自检"，无需人眼/视觉模型逐图看。
//
// sharp 通过依赖注入：`const sharp = deps.sharp || (await import("sharp")).default;`
// —— 与 overlap-template.mjs / pixel-normalizer.mjs 一致：根 vitest 用 fake sharp 注入测试，
// 生成器进程注入真 sharp。
//
// 分层（镜像 seam-core.mjs / overlap-template.mjs 的拆分）：
//   · 纯数学层：computeGroundNoiseFromRaw / computeDominantRunLengthFromRaw /
//     computeRoadDominanceFromRaw / computeSeamContinuityFromRaw —— 只吃已解码的
//     {data,width,height,channels} 原始像素对象，无 sharp 依赖，可用手搓数组直接测试。
//   · sharp 解码层：computeGroundNoiseScore / computeDominantRunLength /
//     computeRoadVisualDominance / computeSeamContinuity —— 负责把传入的 Buffer 解码为
//     raw 像素后调纯数学层；`computeSeamContinuity` 的两个入参本就是"已提取的对齐窄条"
//     Buffer（PNG 或其它 sharp 能解的格式），仍需解码但不做对齐/裁切。
//   · 聚合层：reviewVisualQuality —— 按 opts 里提供了哪些输入，决定计算哪些指标；
//     汇总 pass + issues（中文，量化数值）。
//
// 命名极性约定（与 grid-layout-review.mjs 的 checkerboardScore 一致：*Score 默认"越高越差"）：
//   · groundNoiseScore      0..1，越高 = 越像噪点 = 越差（badness）。
//   · paletteConsistency    0..1，越高 = 越一致 = 越好（goodness，注意极性与上面相反，已在 JSDoc 标注）。
//   · pixelScaleConsistency 0..1，越高 = 越一致 = 越好（goodness）；无参考图时退化为返回原始 dominantRunLength 数值。
//   · roadVisualDominance   0..1，纯比例（无好坏极性，粗代理，见其 JSDoc 的局限性说明）。
//   · seamContinuity        0..1，越高 = 越连续 = 越好（goodness）。

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** 两个 RGB(A) 像素的欧氏距离（只比较 RGB 三通道，忽略 alpha —— 本模块只关心可见色差）。 */
function rgbDistance(data, aOff, bOff) {
  const dr = data[aOff] - data[bOff];
  const dg = data[aOff + 1] - data[bOff + 1];
  const db = data[aOff + 2] - data[bOff + 2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/** 跨两个（可能不同的）像素缓冲区取欧氏距离（用于 seam-continuity 两条窄条比较）。 */
function rgbDistanceAcross(dataA, aOff, dataB, bOff) {
  const dr = dataA[aOff] - dataB[bOff];
  const dg = dataA[aOff + 1] - dataB[bOff + 1];
  const db = dataA[aOff + 2] - dataB[bOff + 2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

// ────────────────────────────────────────────────────────────────────────
// 1) groundNoiseScore —— "孤立噪点像素" 比例
// ────────────────────────────────────────────────────────────────────────

const NOISE_OUTLIER_THRESHOLD = 40; // 像素与其 4 邻的 RGB 欧氏距离 > 此值 → 视为"与该邻居显著不同"。
// 依据：真像素画的色块内部同色/近色（距离通常 <20）；跨材质边界的自然过渡通常也只影响
// 边界一侧的部分邻居，不会 4 个方向同时跳变。40 是"肉眼一眼可辨的色差"经验阈值（类似
// 24-bit RGB 下一次明显的色阶跳变），足以把"真的换了个完全不同颜色"和"同材质内的浅色差"分开。

const NOISE_NEIGHBOR_SIMILARITY_THRESHOLD = 250; // 4 邻彼此之间的最大 RGB 距离 <= 此值 → 不因"邻居分裂成两大阵营"而排除。
// 依据（工程实测，见下）：本判据的第一道门槛"与 4 邻全部显著不同(> outlierThreshold)"本身就已经能
// 天然排除绝大多数"两大色块间的平直/棋盘分界线"像素——因为在轴对齐的分界线（含棋盘格对角相接处）
// 上，任一像素的上下左右 4 邻里，必有至少 2 个仍在同一色块内（与它同色/相近），不会同时 4 邻皆异。
// 实测验证：4 象限纯色块与 8x8 二色棋盘格图，逐像素扫描后"4 邻全部 > 40"的像素数恒为 0；
// 而真正逐像素独立随机的 TV 雪花噪点，"4 邻全部 > 40"的比例可达 95% 以上。
// 因此第二道门槛（本阈值）的角色只是兜底：排除"孤立噪点像素恰好把 4 邻分裂成两个高度不同的
// 阵营"这种更罕见的病态构造（例如单点反走样残留正好卡在多色交界的锐角上）。若把此阈值定得
// 很低（如 30），会连累到真正的 TV 雪花——因为 i.i.d. 随机噪声的 4 邻彼此本就随机地互不相同
// （彼此距离的中位数在完全随机 RGB 下约 150+），错误地把它们当"两大阵营边界"而排除掉，导致
// 噪点检测失灵。250（约 RGB 最大距离 441 的 57%）经验上足以放行 TV 雪花（本模块测试用例中
// 该场景约 0.65 的 groundNoiseScore）同时仍能拦住真正干净色块/棋盘图（恒为 0）。

/**
 * 纯数学：在已解码的 raw RGBA 像素上按网格采样，统计"孤立噪点像素"比例。
 *
 * 判定一个采样点为"噪点像素"当且仅当：
 *   (a) 它与上下左右 4 个采样邻居的 RGB 欧氏距离全部 > NOISE_OUTLIER_THRESHOLD（与谁都不像）；
 *   (b) 且这 4 个邻居两两之间的 RGB 距离的最大值 <= NOISE_NEIGHBOR_SIMILARITY_THRESHOLD
 *       （邻居们本身构成一致背景，排除"正好落在两大色块边界"的情况）。
 *
 * @param {{data:Uint8Array|Buffer, width:number, height:number, channels:number}} raw
 * @param {{ stride?:number, outlierThreshold?:number, neighborSimilarityThreshold?:number }} [opts]
 * @returns {{ groundNoiseScore:number, sampledCount:number, noiseCount:number }}
 */
export function computeGroundNoiseFromRaw(raw, opts = {}) {
  const { data, width, height, channels } = raw;
  const stride = Math.max(1, opts.stride ?? 3);
  const outlierTh = opts.outlierThreshold ?? NOISE_OUTLIER_THRESHOLD;
  const neighborTh = opts.neighborSimilarityThreshold ?? NOISE_NEIGHBOR_SIMILARITY_THRESHOLD;

  const at = (x, y) => (y * width + x) * channels;

  let sampledCount = 0;
  let noiseCount = 0;

  for (let y = stride; y < height - stride; y += stride) {
    for (let x = stride; x < width - stride; x += stride) {
      sampledCount += 1;
      const center = at(x, y);
      const up = at(x, y - stride);
      const down = at(x, y + stride);
      const left = at(x - stride, y);
      const right = at(x + stride, y);

      const dUp = rgbDistance(data, center, up);
      const dDown = rgbDistance(data, center, down);
      const dLeft = rgbDistance(data, center, left);
      const dRight = rgbDistance(data, center, right);

      const differsFromAll =
        dUp > outlierTh && dDown > outlierTh && dLeft > outlierTh && dRight > outlierTh;
      if (!differsFromAll) continue;

      // 邻居两两之间的最大距离（6 对）。
      const neighborPairs = [
        rgbDistance(data, up, down),
        rgbDistance(data, up, left),
        rgbDistance(data, up, right),
        rgbDistance(data, down, left),
        rgbDistance(data, down, right),
        rgbDistance(data, left, right),
      ];
      const maxNeighborDist = Math.max(...neighborPairs);
      if (maxNeighborDist <= neighborTh) {
        noiseCount += 1;
      }
    }
  }

  const groundNoiseScore = sampledCount > 0 ? noiseCount / sampledCount : 0;
  return { groundNoiseScore, sampledCount, noiseCount };
}

/**
 * sharp 解码层：从 PNG/图像 Buffer 计算 groundNoiseScore。
 * @param {Buffer} imageBuffer
 * @param {{ deps?:{sharp?:Function}, stride?:number, outlierThreshold?:number, neighborSimilarityThreshold?:number }} [opts]
 * @returns {Promise<{ groundNoiseScore:number, sampledCount:number, noiseCount:number }>}
 */
export async function computeGroundNoiseScore(imageBuffer, opts = {}) {
  const sharp = opts.deps?.sharp || (await import("sharp")).default;
  const decoded = await sharp(imageBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const raw = {
    data: decoded.data,
    width: decoded.info.width,
    height: decoded.info.height,
    channels: decoded.info.channels,
  };
  return computeGroundNoiseFromRaw(raw, opts);
}

// ────────────────────────────────────────────────────────────────────────
// 2) pixelScaleConsistency / dominantRunLength —— 游程长度分布 → 主导"逻辑像素"尺度
// ────────────────────────────────────────────────────────────────────────

const RUN_LENGTH_SIMILARITY_THRESHOLD = 24; // 同一游程内相邻像素允许的最大 RGB 距离（判定"近似同色"）。
// 依据：略小于噪点判定的 40，因为这里要求的是"看起来像同一色块"的容忍度，真像素画色块内部
// 有时会有 1~2 阶的抗锯齿/阴影渐变，24 足以吞掉这些但不会把两个明显不同的材质连成一个游程。

/**
 * 纯数学：在采样行上做水平游程长度分析，返回游程长度直方图与众数（主导游程长度）。
 * 真正的块状像素画会在其"逻辑像素"边长上产生大量等长游程（例如 8px 色块 → 大量长度=8 的游程）；
 * 随机噪点或模糊图像的游程长度普遍很短（≈1~2）且分散，没有明显众数峰。
 *
 * @param {{data:Uint8Array|Buffer, width:number, height:number, channels:number}} raw
 * @param {{ stride?:number, rowStride?:number, similarityThreshold?:number }} [opts]
 * @returns {{ dominantRunLength:number, histogram:Record<number,number>, totalRuns:number }}
 */
export function computeRunLengthHistogramFromRaw(raw, opts = {}) {
  const { data, width, height, channels } = raw;
  const stride = Math.max(1, opts.stride ?? 3); // 采样列步长（同一游程内比较相邻采样点，非原始相邻像素）
  const rowStride = Math.max(1, opts.rowStride ?? 3); // 采样哪些行
  const simTh = opts.similarityThreshold ?? RUN_LENGTH_SIMILARITY_THRESHOLD;

  const histogram = {};
  let totalRuns = 0;

  for (let y = 0; y < height; y += rowStride) {
    let runStartOff = (y * width) * channels;
    let runLen = 1;
    for (let x = stride; x < width; x += stride) {
      const prevOff = (y * width + (x - stride)) * channels;
      const curOff = (y * width + x) * channels;
      const dist = rgbDistance(data, prevOff, curOff);
      if (dist <= simTh) {
        runLen += 1;
      } else {
        histogram[runLen] = (histogram[runLen] || 0) + 1;
        totalRuns += 1;
        runLen = 1;
        runStartOff = curOff;
      }
    }
    histogram[runLen] = (histogram[runLen] || 0) + 1;
    totalRuns += 1;
    void runStartOff; // 保留变量以便未来扩展（记录游程起点），当前仅用长度统计。
  }

  let dominantRunLength = 1;
  let bestCount = -1;
  for (const [lenStr, count] of Object.entries(histogram)) {
    if (count > bestCount) {
      bestCount = count;
      dominantRunLength = Number(lenStr);
    }
  }

  return { dominantRunLength, histogram, totalRuns };
}

/**
 * pixelScaleConsistency：比较两张图（当前 tile vs 参考图，如风格板或另一张已通过的 tile）的
 * 主导游程长度，转成 0..1 相似度分数（1.0 = 主导尺度完全相同，越偏离越低）。
 * 极性：越高越好（"一致性"读作好）。
 *
 * @param {{data,width,height,channels}} rawA  当前 tile
 * @param {{data,width,height,channels}} rawB  参考图
 * @param {object} [opts]
 * @returns {{ dominantRunLengthA:number, dominantRunLengthB:number, pixelScaleConsistency:number }}
 */
export function computeRunLengthSimilarityFromRaw(rawA, rawB, opts = {}) {
  const a = computeRunLengthHistogramFromRaw(rawA, opts);
  const b = computeRunLengthHistogramFromRaw(rawB, opts);
  const maxLen = Math.max(a.dominantRunLength, b.dominantRunLength);
  const diff = Math.abs(a.dominantRunLength - b.dominantRunLength);
  // 归一化：diff 相对 maxLen 的比例，1 - ratio 即相似度（完全相同 diff=0 → 1.0；diff==maxLen → 0）。
  const pixelScaleConsistency = maxLen > 0 ? clamp01(1 - diff / maxLen) : 1;
  return {
    dominantRunLengthA: a.dominantRunLength,
    dominantRunLengthB: b.dominantRunLength,
    pixelScaleConsistency,
  };
}

/**
 * sharp 解码层：计算主导游程长度（无参考图时）或与参考图比较后的相似度（提供 opts.referenceBuffer 时）。
 *
 * 返回形状依是否提供参考图而不同（文档化，调用方按 `hasReference` 判断）：
 *   - 无参考：{ hasReference:false, dominantRunLength:number, histogram, totalRuns }
 *   - 有参考：{ hasReference:true, dominantRunLengthA, dominantRunLengthB, pixelScaleConsistency }
 *
 * @param {Buffer} imageBuffer
 * @param {{ deps?:{sharp?:Function}, referenceBuffer?:Buffer, stride?:number, rowStride?:number, similarityThreshold?:number }} [opts]
 */
export async function computeDominantRunLength(imageBuffer, opts = {}) {
  const sharp = opts.deps?.sharp || (await import("sharp")).default;
  const decodeOne = async (buf) => {
    const decoded = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return {
      data: decoded.data,
      width: decoded.info.width,
      height: decoded.info.height,
      channels: decoded.info.channels,
    };
  };

  const rawA = await decodeOne(imageBuffer);

  if (!opts.referenceBuffer) {
    const { dominantRunLength, histogram, totalRuns } = computeRunLengthHistogramFromRaw(rawA, opts);
    return { hasReference: false, dominantRunLength, histogram, totalRuns };
  }

  const rawB = await decodeOne(opts.referenceBuffer);
  const cmp = computeRunLengthSimilarityFromRaw(rawA, rawB, opts);
  return { hasReference: true, ...cmp };
}

// ────────────────────────────────────────────────────────────────────────
// 3) roadVisualDominance —— "接近道路色"的像素占比（粗代理）
// ────────────────────────────────────────────────────────────────────────

const ROAD_COLOR_MATCH_THRESHOLD = 30; // 与 roadColorHint 的 RGB 欧氏距离 <= 此值 → 视为"道路色"。
// 依据：与游程相似阈值同量级——允许道路材质内部的阴影/高光变体，但不至于把明显不同色系
// （比如草地绿、水域蓝）误算进道路占比。

/**
 * 纯数学：统计采样像素中与 roadColorHint 颜色接近的比例。
 *
 * 已知局限（不是缺陷，是本方法的固有边界，文档记录）：这只是"颜色接近道路色"的像素占比，
 * **不能**判断这些像素是否真的构成"一条路的形状"——比如一片颜色恰好与道路色相近的泥地、
 * 空地也会被计入。要真正判断"道路是否在画面构图上视觉过重"需要形状/连通性甚至语义理解，
 * 已超出纯像素统计范畴，留给视觉模型评审（不在本模块范围内）。
 *
 * @param {{data,width,height,channels}} raw
 * @param {{r:number,g:number,b:number}} roadColorHint
 * @param {{ stride?:number, matchThreshold?:number }} [opts]
 * @returns {{ roadVisualDominance:number, matchedCount:number, sampledCount:number }}
 */
export function computeRoadDominanceFromRaw(raw, roadColorHint, opts = {}) {
  const { data, width, height, channels } = raw;
  const stride = Math.max(1, opts.stride ?? 3);
  const matchTh = opts.matchThreshold ?? ROAD_COLOR_MATCH_THRESHOLD;

  let sampledCount = 0;
  let matchedCount = 0;
  const hintOffsetData = [roadColorHint.r, roadColorHint.g, roadColorHint.b];

  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const off = (y * width + x) * channels;
      const dr = data[off] - hintOffsetData[0];
      const dg = data[off + 1] - hintOffsetData[1];
      const db = data[off + 2] - hintOffsetData[2];
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);
      sampledCount += 1;
      if (dist <= matchTh) matchedCount += 1;
    }
  }

  const roadVisualDominance = sampledCount > 0 ? matchedCount / sampledCount : 0;
  return { roadVisualDominance, matchedCount, sampledCount };
}

/**
 * sharp 解码层：从 Buffer 计算 roadVisualDominance。
 * @param {Buffer} imageBuffer
 * @param {{ deps?:{sharp?:Function}, roadColorHint:{r:number,g:number,b:number}, stride?:number, matchThreshold?:number }} opts
 */
export async function computeRoadVisualDominance(imageBuffer, opts = {}) {
  if (!opts.roadColorHint) {
    throw new Error("computeRoadVisualDominance: 需要 opts.roadColorHint");
  }
  const sharp = opts.deps?.sharp || (await import("sharp")).default;
  const decoded = await sharp(imageBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const raw = {
    data: decoded.data,
    width: decoded.info.width,
    height: decoded.info.height,
    channels: decoded.info.channels,
  };
  return computeRoadDominanceFromRaw(raw, opts.roadColorHint, opts);
}

// ────────────────────────────────────────────────────────────────────────
// 4) seamContinuity —— 两条已对齐窄条的平均像素色差 → 0..1 分数
// ────────────────────────────────────────────────────────────────────────

const SEAM_MAX_DISTANCE_FOR_ZERO_SCORE = 200; // 平均 RGB 欧氏距离达到/超过此值 → 分数钉在 0。
// 依据：RGB 欧氏距离的理论最大值是 sqrt(255^2*3)≈441（纯黑vs纯白）。选 200（约最大值的45%）
// 作为"零分"上限，而不是用理论最大值 441，是因为实践中"两侧完全不连续的接缝"很少见到
// 纯黑/纯白对撞，而是大片强烈但非极端的色差（如亮草地 vs 深水），200 足以覆盖这种"肉眼明显
// 断裂"的情形并让分数在到达之前就已经很低，避免"必须黑白对撞才给 0 分"这种不敏感的量表。

/**
 * 纯数学：两个已对齐、同尺寸的窄条（raw RGBA）逐像素比较，转 0..1 连续性分数。
 * 假设两条已经是"应该对齐"的匹配条（本函数不做任何裁切/对齐，调用方负责传入已提取的对应窄条）。
 *
 * @param {{data,width,height,channels}} stripA
 * @param {{data,width,height,channels}} stripB
 * @param {{ maxDistanceForZeroScore?:number }} [opts]
 * @returns {{ seamContinuity:number, avgDistance:number, pixelCount:number }}
 */
export function computeSeamContinuityFromRaw(stripA, stripB, opts = {}) {
  if (stripA.width !== stripB.width || stripA.height !== stripB.height) {
    throw new Error(
      `computeSeamContinuityFromRaw: 尺寸不匹配 A=${stripA.width}x${stripA.height} B=${stripB.width}x${stripB.height}`,
    );
  }
  const maxDist = opts.maxDistanceForZeroScore ?? SEAM_MAX_DISTANCE_FOR_ZERO_SCORE;
  const channels = stripA.channels;
  const pixelCount = stripA.width * stripA.height;

  let sumDist = 0;
  for (let p = 0; p < pixelCount; p += 1) {
    const off = p * channels;
    sumDist += rgbDistanceAcross(stripA.data, off, stripB.data, off);
  }
  const avgDistance = pixelCount > 0 ? sumDist / pixelCount : 0;
  const seamContinuity = clamp01(1 - avgDistance / maxDist);
  return { seamContinuity, avgDistance, pixelCount };
}

/**
 * sharp 解码层：两个已提取窄条 Buffer（如 tile A 的最后 N 列 / tile B 的最前 N 列）计算 seamContinuity。
 * 本函数不做提取/对齐，只解码后比较——提取/对齐由调用方（如 overlap-template.mjs 的接缝几何）完成。
 * @param {Buffer} stripABuffer
 * @param {Buffer} stripBBuffer
 * @param {{ deps?:{sharp?:Function}, maxDistanceForZeroScore?:number }} [opts]
 */
export async function computeSeamContinuity(stripABuffer, stripBBuffer, opts = {}) {
  const sharp = opts.deps?.sharp || (await import("sharp")).default;
  const decodeOne = async (buf) => {
    const decoded = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return {
      data: decoded.data,
      width: decoded.info.width,
      height: decoded.info.height,
      channels: decoded.info.channels,
    };
  };
  const stripA = await decodeOne(stripABuffer);
  const stripB = await decodeOne(stripBBuffer);
  return computeSeamContinuityFromRaw(stripA, stripB, opts);
}

// ────────────────────────────────────────────────────────────────────────
// 聚合层：reviewVisualQuality
// ────────────────────────────────────────────────────────────────────────

const DEFAULT_THRESHOLDS = Object.freeze({
  groundNoiseScore: 0.15, // 越高越差；超过判定"疑似随机噪点纹理"。
  pixelScaleConsistency: 0.5, // 越低越差（一致性太低）；仅当提供 referenceBuffer 时校验。
  roadVisualDominance: 0.6, // 越高越差（道路视觉过重）；仅当提供 roadColorHint 时校验。
  seamContinuity: 0.5, // 越低越差（接缝断裂）；仅当提供邻接窄条时校验。
});

/**
 * 聚合评审：按 opts 提供的输入决定计算哪些指标；汇总 pass + issues（中文，量化数值）。
 *
 * @param {Buffer} imageBuffer  待评审的整图（PNG 等 sharp 可解码格式）。
 * @param {object} [opts]
 * @param {{sharp?:Function}} [opts.deps]
 * @param {Buffer} [opts.referenceBuffer]     提供则计算 pixelScaleConsistency 的比较分数。
 * @param {{r:number,g:number,b:number}} [opts.roadColorHint]  提供则计算 roadVisualDominance。
 * @param {Buffer} [opts.neighborEdgeStrip]   与 opts.ownEdgeStrip 搭配，提供则计算 seamContinuity。
 * @param {Buffer} [opts.ownEdgeStrip]        本图侧的已提取窄条（与 neighborEdgeStrip 同尺寸对齐）。
 * @param {object} [opts.thresholds]          覆盖 DEFAULT_THRESHOLDS 的部分字段。
 * @param {number} [opts.stride]              采样步长（透传给各 compute*）。
 * @returns {Promise<{
 *   groundNoiseScore:number,
 *   paletteConsistency:number|null,
 *   pixelScaleConsistency:number|null,
 *   roadVisualDominance:number|null,
 *   seamContinuity:number|null,
 *   pass:boolean,
 *   issues:string[],
 * }>}
 */
export async function reviewVisualQuality(imageBuffer, opts = {}) {
  const TH = { ...DEFAULT_THRESHOLDS, ...(opts.thresholds || {}) };
  const issues = [];

  // groundNoiseScore：恒计算（只需一张图）。
  const noiseResult = await computeGroundNoiseScore(imageBuffer, opts);
  const groundNoiseScore = noiseResult.groundNoiseScore;
  if (groundNoiseScore > TH.groundNoiseScore) {
    issues.push(`地面疑似随机噪点纹理而非像素簇状画法(groundNoiseScore=${round(groundNoiseScore)})`);
  }

  // paletteConsistency：本模块不做调色板量化（属 palette-quantizer.mjs 职责，避免与并行模块重复实现），
  // 此字段恒为 null——聚合返回形状里保留该字段位，供未来接入 palette-quantizer 的结果。
  const paletteConsistency = null;

  // pixelScaleConsistency：仅当提供参考图时计算比较分数；否则跳过（不计入 pass 判定）。
  let pixelScaleConsistency = null;
  if (opts.referenceBuffer) {
    const scaleResult = await computeDominantRunLength(imageBuffer, opts);
    if (scaleResult.hasReference) {
      pixelScaleConsistency = scaleResult.pixelScaleConsistency;
      if (pixelScaleConsistency < TH.pixelScaleConsistency) {
        issues.push(
          `像素颗粒尺度与参考图不一致(pixelScaleConsistency=${round(pixelScaleConsistency)})`,
        );
      }
    }
  }

  // roadVisualDominance：仅当提供 roadColorHint 时计算。
  let roadVisualDominance = null;
  if (opts.roadColorHint) {
    const roadResult = await computeRoadVisualDominance(imageBuffer, opts);
    roadVisualDominance = roadResult.roadVisualDominance;
    if (roadVisualDominance > TH.roadVisualDominance) {
      issues.push(`道路颜色像素占比过高、疑似视觉过重(roadVisualDominance=${round(roadVisualDominance)})`);
    }
  }

  // seamContinuity：仅当提供了一对窄条时计算。
  let seamContinuity = null;
  if (opts.neighborEdgeStrip && opts.ownEdgeStrip) {
    const seamResult = await computeSeamContinuity(opts.ownEdgeStrip, opts.neighborEdgeStrip, opts);
    seamContinuity = seamResult.seamContinuity;
    if (seamContinuity < TH.seamContinuity) {
      issues.push(`接缝两侧色差过大、疑似不连续(seamContinuity=${round(seamContinuity)})`);
    }
  }

  return {
    groundNoiseScore: round(groundNoiseScore),
    paletteConsistency,
    pixelScaleConsistency: pixelScaleConsistency === null ? null : round(pixelScaleConsistency),
    roadVisualDominance: roadVisualDominance === null ? null : round(roadVisualDominance),
    seamContinuity: seamContinuity === null ? null : round(seamContinuity),
    pass: issues.length === 0,
    issues,
  };
}

function round(v) {
  return Math.round(v * 1000) / 1000;
}
