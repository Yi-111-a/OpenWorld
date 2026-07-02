// generators/map/src/pixel-normalizer.mjs
// WX-MAP-REQ-010 (地图出图后处理：像素颗粒统一 — sharp 路径，依赖注入)
//
// 问题：AI 独立生成的多张瓦片贴图，即便同属一套"像素画"风格，实际渲染出的"像素颗粒"
// 粗细可能不一致（有的块状更明显，有的更细腻）。本模块在生成后对每张瓦片做统一的
// "降到逻辑分辨率再放大回原尺寸"处理，把所有瓦片的视觉颗粒钉死在同一个 logicalPx 上。
//
// sharp 通过依赖注入：`const sharp = deps.sharp || (await import("sharp")).default;`
// —— 与 overlap-template.mjs 一致，方便根 vitest 用 fake sharp 测试、生成器进程注入真 sharp。
//
// 核心两步（对称但内核不同，理由见下）：
//   1) 降采样 fromPx -> logicalPx：用 sharp 默认核（Lanczos3，"cubic" 亦可）而非 nearest。
//      纯 nearest 降采样是对像素做"抽稀采样"，会丢弃被跳过像素携带的信息、在细节丰富的
//      像素画上产生锯齿/摩尔纹（aliasing）；lanczos3/cubic 这类"区域感知"重采样核在降采样时
//      对目标像素范围内的原图像素做加权平均，等价于告诉每个新格子"我对应的原图区域大致是
//      什么颜色"，更能代表该区域观感，从而让降采样后的低分辨率结果更干净、更适合作为
//      "逻辑像素网格"的每格代表色。
//   2) 升采样 logicalPx -> fromPx：**必须**用 nearest（sharp `{ kernel: "nearest" }`）。
//      这一步是为了把每个逻辑像素原样"放大"成一个 fromPx/logicalPx 边长的正方形色块，
//      产生锐利硬边——这正是像素画的"颗粒感"。若这里也用 lanczos/cubic，会在色块边界上
//      引入渐变模糊，抹掉硬边，等于白做了第 1 步。
//
// 因此：降采样用「非 nearest（默认 lanczos3）」保证代表色准确、抗锯齿；升采样恒定用「nearest」
// 保证硬边块状颗粒。二者内核不同是刻意设计，不是笔误。

/**
 * 把图像统一到指定的逻辑像素网格颗粒（downscale→upscale 往返），输出与输入同尺寸的 PNG。
 *
 * @param {Buffer} imageBuffer  输入 PNG（应为 fromPx×fromPx，但不强制校验源尺寸——sharp resize 会按目标尺寸重采样）
 * @param {object} opts
 * @param {number} opts.fromPx      原始/目标边长（正方形），如 2048
 * @param {number} opts.logicalPx   降到的逻辑网格边长，如 64；决定"颗粒"粗细，越小越块状
 * @param {{ sharp?: Function }} [opts.deps]
 * @returns {Promise<Buffer>}  PNG buffer，尺寸 fromPx×fromPx
 */
export async function normalizePixelGrid(imageBuffer, { fromPx, logicalPx, deps = {} } = {}) {
  if (!Number.isFinite(fromPx) || fromPx <= 0) {
    throw new Error(`normalizePixelGrid: 非法 fromPx=${fromPx}`);
  }
  if (!Number.isFinite(logicalPx) || logicalPx <= 0) {
    throw new Error(`normalizePixelGrid: 非法 logicalPx=${logicalPx}`);
  }

  const sharp = deps.sharp || (await import("sharp")).default;

  // 第 1 步：降采样到 logicalPx×logicalPx。用默认核（lanczos3，区域感知）而非 nearest，
  // 避免像素画细节在抽稀采样下产生锯齿/摩尔纹——见文件头注释。
  const downscaled = await sharp(imageBuffer)
    .resize(logicalPx, logicalPx, { kernel: "cubic" })
    .png()
    .toBuffer();

  // 第 2 步：升采样回 fromPx×fromPx，强制 nearest 以产生锐利硬边块状颗粒。
  const renormalized = await sharp(downscaled)
    .resize(fromPx, fromPx, { kernel: "nearest" })
    .png()
    .toBuffer();

  return renormalized;
}

/**
 * 纯函数：给定最终输出分辨率 fromPx 与期望的"逻辑像素格在输出图中的大致边长" targetCellPx，
 * 推荐一个 logicalPx（= fromPx / 每格像素数，四舍五入取整），并夹到合理范围 [64, fromPx]。
 *
 * 例：fromPx=2048、targetCellPx=32 → 每格约 32px → logicalPx ≈ 2048/32 = 64。
 * 例：fromPx=2048、targetCellPx=8  → 每格约 8px  → logicalPx ≈ 2048/8 = 256。
 *
 * @param {number} fromPx        输出图边长（正方形），如 2048
 * @param {number} targetCellPx  期望的逻辑像素格边长（在 fromPx 空间下），如 32
 * @returns {number} logicalPx，整数，夹到 [64, fromPx]
 */
export function recommendLogicalPx(fromPx, targetCellPx) {
  if (!Number.isFinite(fromPx) || fromPx <= 0) {
    throw new Error(`recommendLogicalPx: 非法 fromPx=${fromPx}`);
  }
  if (!Number.isFinite(targetCellPx) || targetCellPx <= 0) {
    throw new Error(`recommendLogicalPx: 非法 targetCellPx=${targetCellPx}`);
  }

  const raw = fromPx / targetCellPx;
  let logicalPx = Math.round(raw);

  const lowerBound = 64;
  const upperBound = fromPx;
  if (logicalPx < lowerBound) logicalPx = lowerBound;
  if (logicalPx > upperBound) logicalPx = upperBound;

  return logicalPx;
}
