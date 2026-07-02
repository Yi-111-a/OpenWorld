// 四边羽化：简单线性 Alpha 渐变（spec 六允许「第一版简单 Alpha 渐变」）。
// featherPct 为该边羽化深度（占 tile 该维度百分比 0..50）：距边 0% → alpha 0，达到 featherPct% → alpha 1。
// 纯函数，无 DOM，可单测；实际像素写入在 render/canvas.ts。

import { clamp } from "./geometry";
import type { Feather } from "./types";

/** 单边 alpha：距该边 distancePct（%）、该边羽化 featherPct（%）→ [0,1]。 */
export function edgeAlpha(distancePct: number, featherPct: number): number {
  if (featherPct <= 0) return 1;                 // 该边不羽化 → 全不透明
  const f = clamp(featherPct, 0, 50);
  if (distancePct >= f) return 1;
  return clamp(distancePct / f, 0, 1);           // 线性渐变
}

/**
 * 像素 (x,y) 在 w×h 画布中的羽化 alpha 乘子 = 四边渐变之积（角落双边相乘 → 更快淡出）。
 */
export function featherAlphaAt(x: number, y: number, w: number, h: number, feather: Feather): number {
  const xDenom = Math.max(1, w - 1);
  const yDenom = Math.max(1, h - 1);
  const topPct = (y / yDenom) * 100;
  const bottomPct = ((h - 1 - y) / yDenom) * 100;
  const leftPct = (x / xDenom) * 100;
  const rightPct = ((w - 1 - x) / xDenom) * 100;
  return edgeAlpha(topPct, feather.top)
    * edgeAlpha(bottomPct, feather.bottom)
    * edgeAlpha(leftPct, feather.left)
    * edgeAlpha(rightPct, feather.right);
}

export function emptyFeather(): Feather {
  return { top: 0, right: 0, bottom: 0, left: 0 };
}

/** 羽化是否全 0（可跳过昂贵的逐像素处理）。 */
export function isNoFeather(f: Feather): boolean {
  return f.top === 0 && f.right === 0 && f.bottom === 0 && f.left === 0;
}
