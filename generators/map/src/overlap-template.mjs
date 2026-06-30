// generators/map/src/overlap-template.mjs
// WX-MAP-REQ-009 (扩展：共享接缝 overlap 模板合成 — sharp 路径，依赖注入)
//
// 用 sharp 把"已生成邻块"的重叠带贴成一张与目标块同尺寸的透明 overlap 模板，并导出对应掩码；
// 生成后用掩码逐字节复原受保护像素（restoreProtectedPixels），保证接缝逐像素一致。
//
// sharp 通过依赖注入：`const sharp = deps.sharp || (await import("sharp")).default;`
// —— 这样根 vitest 无需原生二进制即可用 fake sharp 测试本模块；真实路径在生成器进程注入真 sharp。
//
// 关键陷阱（务必遵守，已在下方实现里落实）：
//   1) extract / raw 读取前必须先 .ensureAlpha()——否则源图无 alpha 时通道数/索引会错。
//   2) 永远不要 .resize() 这些窄条——重采样会触发 premultiply/边缘羽化，破坏"逐像素一致"的接缝保证。
//   3) 透明底必须 channels:4 且 background.alpha:0——否则合成出的模板带不透明底，掩码全 255。

import { overlapBand, restoreProtectedRaw } from "./seam-core.mjs";

/**
 * 构建 overlap 模板 + 掩码。
 * neighbors 仅含**已生成邻块**：{ dir, neighborEdgeSide, image:Buffer, rect:{width,height} }。
 *
 * @param {object} args
 * @param {{width:number,height:number}} args.targetRect
 * @param {Array<{dir:string,neighborEdgeSide:string,image:Buffer,rect:{width:number,height:number}}>} args.neighbors
 * @param {number} [args.overlapFraction]
 * @param {{ sharp?: Function }} [args.deps]
 * @returns {Promise<{ templateBuf:Buffer, maskBuf:Buffer, bands:Array<object> }>}
 */
export async function buildOverlapTemplate({ targetRect, neighbors, overlapFraction, deps = {} }) {
  const sharp = deps.sharp || (await import("sharp")).default;

  const entries = [];
  const bands = [];
  for (const neighbor of neighbors) {
    const band = overlapBand(targetRect, neighbor.rect, neighbor.dir, { overlapFraction });
    bands.push(band);
    // ensureAlpha 后再 extract——保证窄条始终 4 通道；绝不 resize（premultiply 陷阱）。
    const strip = await sharp(neighbor.image)
      .ensureAlpha()
      .extract(band.srcRect)
      .raw()
      .toBuffer({ resolveWithObject: true });
    entries.push({
      input: strip.data,
      raw: { width: band.srcRect.width, height: band.srcRect.height, channels: 4 },
      left: band.dstRect.left,
      top: band.dstRect.top,
    });
  }

  // 透明底：channels:4 + background.alpha:0（否则掩码会全 255）。
  const base = sharp({
    create: {
      width: targetRect.width,
      height: targetRect.height,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  });
  const templateBuf = await base.composite(entries).png().toBuffer();

  // 由模板的 alpha 导出二值掩码（alpha>0 → 白不透明；否则黑不透明）。读取前 ensureAlpha。
  const decoded = await sharp(templateBuf)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = decoded.info;
  const px = width * height;
  const maskRGBA = Buffer.alloc(px * 4);
  const aIdx = channels - 1;
  for (let i = 0; i < px; i += 1) {
    const alpha = decoded.data[i * channels + aIdx];
    const v = alpha > 0 ? 255 : 0;
    const o = i * 4;
    maskRGBA[o] = v;
    maskRGBA[o + 1] = v;
    maskRGBA[o + 2] = v;
    maskRGBA[o + 3] = 255;
  }
  const maskBuf = await sharp(maskRGBA, { raw: { width, height, channels: 4 } }).png().toBuffer();

  return { templateBuf, maskBuf, bands };
}

/**
 * 用掩码把生成图上的受保护像素逐字节换回 overlap 模板（接缝复原）。
 * 三图各自 decode（ensureAlpha→raw），维度不匹配则抛错；复原走 seam-core 的 restoreProtectedRaw。
 *
 * @param {Buffer} generatedBuf
 * @param {Buffer} overlapTemplateBuf
 * @param {Buffer} maskBuf
 * @param {{ threshold?: number, deps?: { sharp?: Function } }} [opts]
 * @returns {Promise<Buffer>}  与 generated 同尺寸/同通道的 PNG
 */
export async function restoreProtectedPixels(
  generatedBuf,
  overlapTemplateBuf,
  maskBuf,
  { threshold = 8, deps = {} } = {},
) {
  const sharp = deps.sharp || (await import("sharp")).default;

  const decode = async (buf) => {
    const d = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { data: d.data, width: d.info.width, height: d.info.height, channels: d.info.channels };
  };

  const generated = await decode(generatedBuf);
  const overlap = await decode(overlapTemplateBuf);
  const mask = await decode(maskBuf);

  if (
    generated.width !== overlap.width ||
    generated.height !== overlap.height ||
    generated.width !== mask.width ||
    generated.height !== mask.height
  ) {
    throw new Error(
      `restoreProtectedPixels: 维度不匹配 generated=${generated.width}x${generated.height} ` +
        `overlap=${overlap.width}x${overlap.height} mask=${mask.width}x${mask.height}`,
    );
  }

  const out = restoreProtectedRaw(generated, overlap, mask, {
    threshold,
    channels: generated.channels,
  });

  return sharp(out.data, {
    raw: { width: generated.width, height: generated.height, channels: generated.channels },
  })
    .png()
    .toBuffer();
}
