// 浏览器 canvas 渲染工具：overlap 模板合成 / 四边羽化 / 完整拼接导出。
// 依赖 DOM canvas；核心几何全部来自 ../core（纯函数，已单测）。
// 像素图一律关闭平滑插值（imageSmoothingEnabled=false），保证像素风不被模糊（spec 七/测试 13）。

import type { MapTile } from "../core/types";
import {
  templateLayerOffset, tilePixelSize, computeBounds, tileRect, findTemplateNeighbors,
} from "../core/geometry";
import { featherAlphaAt, isNoFeather } from "../core/feather";
import { CENTER_ID } from "../core/project";

export type ImageMap = Map<string, HTMLImageElement>;

/** 从 URL 载入 HTMLImageElement。 */
export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`load image failed: ${url}`));
    img.src = url;
  });
}

export function canvasToBlob(canvas: HTMLCanvasElement, type = "image/png"): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob null"))), type);
  });
}

function newCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  return c;
}

/**
 * 生成目标（空）tile 的 overlap 模板画布：
 * 透明底（未覆盖区 alpha=0）+ 已完成邻居的重叠像素画在正确偏移处（越界部分被裁掉，只留重叠）。
 * 模板尺寸 = 目标 tile 像素尺寸；不应用羽化（原始像素）。
 */
export function makeOverlapTemplateCanvas(
  target: MapTile, neighbors: MapTile[], unitW: number, unitH: number, images: ImageMap,
): HTMLCanvasElement {
  const size = tilePixelSize(target, unitW, unitH);
  const canvas = newCanvas(size.width, size.height);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false; // 像素风：不插值
  // 透明底：新建 canvas 默认全透明，无需 clear。
  for (const nb of neighbors) {
    const img = images.get(nb.id);
    if (!img) continue;
    const o = templateLayerOffset(target, nb, unitW, unitH);
    ctx.drawImage(img, o.offsetX, o.offsetY, o.drawWidth, o.drawHeight);
  }
  return canvas;
}

/** 便捷：直接由整个 tiles 列表找邻居并合成模板。 */
export function templateForTile(
  target: MapTile, tiles: MapTile[], unitW: number, unitH: number, images: ImageMap,
): HTMLCanvasElement {
  const neighbors = findTemplateNeighbors(target, tiles);
  return makeOverlapTemplateCanvas(target, neighbors, unitW, unitH, images);
}

/**
 * 把图像画进 wPx×hPx 画布，并按四边羽化改写 alpha 通道（非破坏：新画布，不改源图）。
 * 无羽化时直接原样绘制。
 */
export function featheredImageCanvas(
  image: HTMLImageElement, feather: MapTile["feather"], wPx: number, hPx: number,
): HTMLCanvasElement {
  const canvas = newCanvas(wPx, hPx);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image, 0, 0, wPx, hPx);
  if (isNoFeather(feather)) return canvas;
  const data = ctx.getImageData(0, 0, wPx, hPx);
  const px = data.data;
  for (let y = 0; y < hPx; y++) {
    for (let x = 0; x < wPx; x++) {
      const a = featherAlphaAt(x, y, wPx, hPx, feather);
      if (a >= 1) continue;
      const idx = (y * wPx + x) * 4 + 3;
      px[idx] = Math.round(px[idx] * a);
    }
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

/**
 * 拼接全部已完成 tile 为一张大图（正确处理负坐标；应用羽化；中心 tile 不羽化；关平滑）。
 */
export function stitchCanvas(tiles: MapTile[], images: ImageMap, unitW: number, unitH: number): HTMLCanvasElement {
  const done = tiles.filter((t) => t.status === "complete" && images.get(t.id));
  const b = computeBounds(done);
  const wPx = Math.max(1, Math.round((b.maxX - b.minX) * unitW));
  const hPx = Math.max(1, Math.round((b.maxY - b.minY) * unitH));
  const canvas = newCanvas(wPx, hPx);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  for (const t of done) {
    const img = images.get(t.id)!;
    const r = tileRect(t, unitW, unitH, b.minX, b.minY);
    const drawable = (t.id === CENTER_ID || isNoFeather(t.feather))
      ? img
      : featheredImageCanvas(img, t.feather, r.width, r.height);
    ctx.drawImage(drawable, r.left, r.top, r.width, r.height);
  }
  return canvas;
}

/** 触发浏览器下载一个 Blob。 */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
