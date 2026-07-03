/**
 * 帧对齐归一化(双轴):图生图模型自画的网格与均匀网格存在系统性漂移——
 * 垂直方向:各行基线不齐(站立帧悬空、内容溢出格界);
 * 水平方向:自画格距比均匀格窄,质心随列号单调漂移(实测整行扫过 20-35px),
 * 播放动画时表现为上下走"左右摆"、左右走"前后蹿"。
 * 本步骤按内容检测每帧精灵,在其所属格子内平移:
 *   垂直:最低不透明像素 → 格底上方 footMargin px;
 *   水平:alpha 加权质心 → 格子水平中心。
 * 确定性、无 AI;检测失败(band/帧数对不上)时抛错,由调用方决定回退。
 * 注:成品应为 cols*170 × rows*204(如 1020×1020),使格子与客户端切帧网格完全重合。
 */
import sharp from "sharp";

const ALPHA_THR = 64;

/**
 * @param {Buffer} pngBuffer 透明底精灵表(cols×rows 均匀网格)
 * @returns {Promise<Buffer>} 归一化后的 PNG
 */
export async function normalizeFootline(pngBuffer, {
  cols = 6,
  rows = 5,
  framesPerRow = [6, 6, 6, 3, 0],
  footMargin = 12,
  rowGapTol = 16,
  colGapTol = 6,
} = {}) {
  const { data, info } = await sharp(pngBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const cw = width / cols;
  const ch = height / rows;
  const px = new Uint8Array(data);
  const alphaAt = (x, y) => px[(y * width + x) * channels + 3];

  // 1) 整图按行扫内容 → 聚成横向内容带(每带 = 一个动画行,允许内容越过格界)
  const rowHas = new Array(height).fill(false);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (alphaAt(x, y) >= ALPHA_THR) { rowHas[y] = true; break; }
    }
  }
  const bands = clusterTrue(rowHas, rowGapTol);
  const expectedBands = framesPerRow.filter((n) => n > 0).length;
  if (bands.length !== expectedBands) {
    throw new Error(`内容带数 ${bands.length} != 预期 ${expectedBands}(网格检测失败)`);
  }

  // 2) 带 → 网格行;带内按列扫内容 → 帧段;逐帧算 bbox + 质心 → 平移量
  const moves = []; // { x0,x1,y0,y1, dx,dy }
  for (const band of bands) {
    const gridRow = Math.min(rows - 1, Math.floor(((band.start + band.end) / 2) / ch));
    const expectFrames = framesPerRow[gridRow];
    const colHas = new Array(width).fill(false);
    for (let x = 0; x < width; x++) {
      for (let y = band.start; y <= band.end; y++) {
        if (alphaAt(x, y) >= ALPHA_THR) { colHas[x] = true; break; }
      }
    }
    const segs = clusterTrue(colHas, colGapTol);
    if (segs.length !== expectFrames) {
      throw new Error(`行${gridRow + 1} 检测到 ${segs.length} 帧 != 预期 ${expectFrames}`);
    }
    for (const seg of segs) {
      const gridCol = Math.min(cols - 1, Math.floor(((seg.start + seg.end) / 2) / cw));
      // 该帧的精确 bbox + alpha 加权质心
      let top = -1, bottom = -1, aSum = 0, axSum = 0;
      for (let y = band.start; y <= band.end; y++) {
        let rowHit = false;
        for (let x = seg.start; x <= seg.end; x++) {
          const a = alphaAt(x, y);
          if (a >= ALPHA_THR) {
            rowHit = true;
            aSum += a; axSum += a * x;
          }
        }
        if (rowHit) { if (top < 0) top = y; bottom = y; }
      }
      const cellTop = Math.round(gridRow * ch);
      const cellBottom = Math.round((gridRow + 1) * ch) - 1;
      const cellLeft = Math.round(gridCol * cw);
      const cellRight = Math.round((gridCol + 1) * cw) - 1;

      let dy = (cellBottom - footMargin) - bottom;
      if (top + dy < cellTop) dy = cellTop - top; // 太高放不下:顶格,保脚不保头距

      const centroidX = axSum / aSum;
      let dx = Math.round(cellLeft + cw / 2 - centroidX);
      // 水平不越出格界
      if (seg.start + dx < cellLeft) dx = cellLeft - seg.start;
      if (seg.end + dx > cellRight) dx = cellRight - seg.end;

      if (dx !== 0 || dy !== 0) {
        moves.push({ x0: seg.start, x1: seg.end, y0: top, y1: bottom, dx, dy });
      }
    }
  }

  // 3) 应用平移:先清所有原 bbox,再从快照整块搬到目标位(段间不重叠,顺序无关)
  const out = new Uint8Array(px);
  for (const m of moves) {
    for (let y = m.y0; y <= m.y1; y++) {
      for (let x = m.x0; x <= m.x1; x++) {
        const i = (y * width + x) * channels;
        out[i] = 0; out[i + 1] = 0; out[i + 2] = 0; out[i + 3] = 0;
      }
    }
  }
  for (const m of moves) {
    for (let y = m.y0; y <= m.y1; y++) {
      for (let x = m.x0; x <= m.x1; x++) {
        const src = (y * width + x) * channels;
        if (px[src + 3] === 0) continue; // 只搬有内容的像素,避免矩形空角抹掉邻近内容
        const dst = ((y + m.dy) * width + (x + m.dx)) * channels;
        out[dst] = px[src]; out[dst + 1] = px[src + 1];
        out[dst + 2] = px[src + 2]; out[dst + 3] = px[src + 3];
      }
    }
  }

  return sharp(Buffer.from(out.buffer), { raw: { width, height, channels } })
    .png()
    .toBuffer();
}

function clusterTrue(flags, gapTol) {
  const bands = [];
  let start = -1, lastTrue = -1;
  for (let i = 0; i < flags.length; i++) {
    if (!flags[i]) continue;
    if (start < 0) { start = i; }
    else if (i - lastTrue > gapTol) { bands.push({ start, end: lastTrue }); start = i; }
    lastTrue = i;
  }
  if (start >= 0) bands.push({ start, end: lastTrue });
  return bands;
}
