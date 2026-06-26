// server/src/api/walkability.ts
// WX-MOVE-REQ-004 — 服务端像素可走性校验（复用世界的 map/05-walkable-grid.json）。
//
// 约定（与生成产物一致）：grid[gy][gx] === 1 表示可走；0 表示阻挡。
// 像素 → 网格：gx=floor(x/tileSize), gy=floor(y/tileSize)。
// 无 walkable-grid 文件时，仅做地图边界校验（退化但安全）。

import fs from "node:fs";
import path from "node:path";
import { getWorldDir } from "../utils/config-loader.js";
import type { WorldSizeConfig } from "../types/index.js";

interface WalkableGrid {
  gridWidth: number;
  gridHeight: number;
  grid: number[][];
}

let cache: WalkableGrid | null = null;
let cacheDir: string | null = null;

function loadGrid(): WalkableGrid | null {
  const dir = getWorldDir();
  if (!dir) return null;
  if (cache !== null && cacheDir === dir) return cache;

  const p = path.join(dir, "map", "05-walkable-grid.json");
  cacheDir = dir;
  if (!fs.existsSync(p)) {
    cache = null;
    return null;
  }
  cache = JSON.parse(fs.readFileSync(p, "utf-8")) as WalkableGrid;
  return cache;
}

/** 像素坐标是否可走：整数 + 在地图边界内 + （若有网格）落在可走格。 */
export function isPixelWalkable(
  x: number,
  y: number,
  worldSize: WorldSizeConfig | null,
): boolean {
  if (!Number.isInteger(x) || !Number.isInteger(y)) return false;
  if (!worldSize) return false;
  if (x < 0 || y < 0 || x >= worldSize.width || y >= worldSize.height) return false;

  const grid = loadGrid();
  if (!grid) return true; // 无网格：仅边界约束。

  const tileSize =
    worldSize.tileSize && Number.isFinite(worldSize.tileSize) ? worldSize.tileSize : 8;
  const gx = Math.floor(x / tileSize);
  const gy = Math.floor(y / tileSize);
  if (gx < 0 || gy < 0 || gx >= grid.gridWidth || gy >= grid.gridHeight) return false;
  return grid.grid[gy]?.[gx] === 1;
}

/** 仅供测试：清空 walkable-grid 缓存。 */
export function resetWalkabilityCacheForTests(): void {
  cache = null;
  cacheDir = null;
}
