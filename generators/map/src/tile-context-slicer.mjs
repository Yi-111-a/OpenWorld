// generators/map/src/tile-context-slicer.mjs
// WX-GEN-REQ-017（拟）— 「带上下文的分块切片」：把一张 n×n 大图按 tile 切开，
// 每块向外多裁一圈邻居像素（marginFraction，世界边缘处夹紧），供后续拼图/去接缝步骤使用。
//
// 纯几何（computeContextRect）与 sharp-DI 提取（sliceWithContext）分离：
// 前者无 sharp、可独立单测；后者用 `deps.sharp || (await import("sharp")).default` 的依赖注入模式
// （镜像 overlap-template.mjs），令 root vitest 可注入 fake sharp。

/**
 * 纯几何：计算某 (row,col) tile 的「带边距裁剪矩形」（像素），世界边界处夹紧（不越界、不 wraparound）。
 * @param {number} row  tile 行号（0-based）
 * @param {number} col  tile 列号（0-based）
 * @param {{n:number, blk:number, cellPx:number, marginFraction?:number}} opts
 * @returns {{left:number, top:number, width:number, height:number}} 像素矩形，已夹紧到 [0, n*blk*cellPx)
 */
export function computeContextRect(row, col, opts = {}) {
  const { n, blk, cellPx, marginFraction = 0.15 } = opts;
  const tilePx = blk * cellPx;
  const worldPx = n * tilePx;
  const margin = Math.round(tilePx * marginFraction);

  const tileLeft = col * tilePx;
  const tileTop = row * tilePx;
  const tileRight = tileLeft + tilePx;
  const tileBottom = tileTop + tilePx;

  const left = Math.max(0, tileLeft - margin);
  const top = Math.max(0, tileTop - margin);
  const right = Math.min(worldPx, tileRight + margin);
  const bottom = Math.min(worldPx, tileBottom + margin);

  return { left, top, width: right - left, height: bottom - top };
}

/**
 * 计算某 tile 自身边界在其（可能带边距的）裁剪块内的相对矩形 —— 供调用方区分
 * "这是本 tile" vs "这是借用的邻居上下文"。
 * @param {number} row
 * @param {number} col
 * @param {{n:number, blk:number, cellPx:number, marginFraction?:number}} opts
 * @returns {{left:number, top:number, width:number, height:number}} 相对裁剪块左上角的像素矩形
 */
export function computeTileRectInCrop(row, col, opts = {}) {
  const { blk, cellPx } = opts;
  const tilePx = blk * cellPx;
  const cropRect = computeContextRect(row, col, opts);
  const tileLeft = col * tilePx;
  const tileTop = row * tilePx;
  return {
    left: tileLeft - cropRect.left,
    top: tileTop - cropRect.top,
    width: tilePx,
    height: tilePx,
  };
}

/**
 * sharp-DI：把一张 n×n 网格的整图源图，按每个 tile 的带边距裁剪矩形切成 n*n 份。
 * @param {Buffer} imageBuffer  源图（PNG/原始像素，交给 sharp 解码）
 * @param {object} args
 * @param {number} args.imageWidth   源图宽（像素，供调用方声明，未用于裁剪计算本身，仅记录/校验用途）
 * @param {number} args.imageHeight  源图高（像素）
 * @param {number} args.n           每边 tile 数
 * @param {number} args.blk         每 tile 的格数
 * @param {number} args.cellPx      每格像素数
 * @param {number} [args.marginFraction=0.15]  裁剪边距（tile 像素尺寸的比例，每侧；世界边缘处夹紧）
 * @param {{sharp?:Function}} [args.deps]
 * @returns {Promise<Array<{row:number, col:number, buffer:Buffer, srcRect:{left:number,top:number,width:number,height:number}, tileRectInCrop:{left:number,top:number,width:number,height:number}}>>}
 */
export async function sliceWithContext(imageBuffer, args = {}) {
  const { imageWidth, imageHeight, n, blk, cellPx, marginFraction = 0.15, deps = {} } = args;
  const sharp = deps.sharp || (await import("sharp")).default;

  const opts = { n, blk, cellPx, marginFraction };
  const out = [];
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const srcRect = computeContextRect(row, col, opts);
      const tileRectInCrop = computeTileRectInCrop(row, col, opts);
      const buffer = await sharp(imageBuffer)
        .ensureAlpha()
        .extract({ left: srcRect.left, top: srcRect.top, width: srcRect.width, height: srcRect.height })
        .png()
        .toBuffer();
      out.push({ row, col, buffer, srcRect, tileRectInCrop });
    }
  }
  // imageWidth/imageHeight 目前仅作为调用契约的一部分保留（未来可用于校验源图尺寸与 n*blk*cellPx 是否吻合）。
  void imageWidth;
  void imageHeight;
  return out;
}
