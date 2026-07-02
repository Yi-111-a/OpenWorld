// 与 WorldX 的最小适配接口（spec 十）。本轮仅导出一个稳定的数据结构，NOT 接入碰撞/TMJ/mapGraph/NPC。
// 这是「将来如何接入」的占位契约：把 Demo 的世界单位 tile 布局，导出为像素坐标的 tile 清单 + 总边界。
// 纯函数、无 DOM。

import type { Project } from "./types";
import { computeBounds, tileRect } from "./geometry";

export type FrameMapExport = {
  bounds: { x: number; y: number; width: number; height: number };
  tiles: Array<{ id: string; imagePath: string; x: number; y: number; width: number; height: number }>;
};

/**
 * 把项目导出为像素坐标的 FrameMapExport。imagePathFor：tile → 图片相对路径（如 "images/0_0.png"）。
 * 只包含已完成 tile。bounds 以像素表达（x/y 恒为 0，width/height 为拼接总尺寸）。
 */
export function toFrameMapExport(
  project: Project, unitW: number, unitH: number, imagePathFor: (id: string) => string,
): FrameMapExport {
  const done = project.tiles.filter((t) => t.status === "complete");
  const b = computeBounds(done);
  const width = Math.max(1, Math.round((b.maxX - b.minX) * unitW));
  const height = Math.max(1, Math.round((b.maxY - b.minY) * unitH));
  return {
    bounds: { x: 0, y: 0, width, height },
    tiles: done.map((t) => {
      const r = tileRect(t, unitW, unitH, b.minX, b.minY);
      return { id: t.id, imagePath: imagePathFor(t.id), x: r.left, y: r.top, width: r.width, height: r.height };
    }),
  };
}
