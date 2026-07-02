// server/src/api/walkability.ts
// WX-MOVE-REQ-004 — 服务端像素可走性校验（复用世界的 map/05-walkable-grid.json）。
//
// 约定（与生成产物一致，且与 world-manager.ts#isWalkableTile / 客户端 MapManager.isWalkable 对齐）：
// grid[gy][gx] === 0 表示可走；非 0（通常 1）表示阻挡。
// 像素 → 网格：gx=floor(x/tileSize), gy=floor(y/tileSize)。
// 无 walkable-grid 文件时，仅做地图边界校验（退化但安全）。
//
// 历史 bug（已修复）：本文件曾误判 === 1 为可走（与本项目所有生成器 [step5-compute-grid /
// multi-map-runner#synthOneMap / quad-layout / grid-world-bundle] 及 world-manager.ts/客户端
// MapManager 的 0=可走 约定相反），导致真实生成世界里 /api/move-self 对绝大多数合法可走坐标
// 返回 422、只对少数阻挡格误判通过——玩家表现为「WASD 走着走着卡住/位置对不上」。
//
// 第二个历史 bug（已修复）：本文件只会读取 `<worldDir>/map/05-walkable-grid.json` 这一个扁平路径，
// 是单图世界（Phase 1）遗留假设。多地图世界（Phase 2+，含九宫格/quad/全局 Blueprint）每张图的网格在
// `<worldDir>/map/<mapId>/05-walkable-grid.json`，该扁平路径根本不存在 → loadGrid() 恒为 null 不是
// 问题本身；真正致命的是 `isPixelWalkable` 在 `!worldSize` 时直接 `return false`，而多地图世界的
// 全局 `getWorldSize()`（也只读扁平 `map/06-final.tmj`）同样恒为 null → 服务端对多地图世界的
// **所有**坐标一律拒绝（与是否按对角线/两键无关，只是对角线更常触发穿门重载、把这一直没更新的
// 权威坐标暴露出来，才被感知为「按两个键才卡」）。修复：调用方按角色当前 mapId 传入该图专属的
// worldSize + walkable-grid 相对路径（见 move-self.ts）；未传入时退回旧的全局扁平路径（单图世界
// 及既有测试零回归）。

import fs from "node:fs";
import path from "node:path";
import { getWorldDir } from "../utils/config-loader.js";
import type { WorldSizeConfig } from "../types/index.js";

interface WalkableGrid {
  gridWidth: number;
  gridHeight: number;
  grid: number[][];
}

const LEGACY_RELATIVE_PATH = path.join("map", "05-walkable-grid.json");

// 按「世界目录 + 网格相对路径」缓存（多地图世界同一 worldDir 下不同 mapId 各有一份网格）。
let cache: WalkableGrid | null = null;
let cacheKey: string | null = null;

function loadGrid(relativeGridPath: string): WalkableGrid | null {
  const dir = getWorldDir();
  if (!dir) return null;
  const key = `${dir}::${relativeGridPath}`;
  if (cache !== null && cacheKey === key) return cache;

  const p = path.join(dir, relativeGridPath);
  cacheKey = key;
  if (!fs.existsSync(p)) {
    cache = null;
    return null;
  }
  cache = JSON.parse(fs.readFileSync(p, "utf-8")) as WalkableGrid;
  return cache;
}

/**
 * 像素坐标是否可走：整数 + 在地图边界内 + （若有网格）落在可走格（0=可走）。
 * @param worldSize 该坐标所在**具体那张图**的 worldSize（多地图世界不得用全局静态值）。
 * @param gridRelativePath 该图 walkable-grid.json 相对世界目录的路径（如 `map/cell_1_2/05-walkable-grid.json`）；
 *   省略时退回单图世界的旧扁平路径 `map/05-walkable-grid.json`（向后兼容）。
 */
export function isPixelWalkable(
  x: number,
  y: number,
  worldSize: WorldSizeConfig | null,
  gridRelativePath: string = LEGACY_RELATIVE_PATH,
): boolean {
  if (!Number.isInteger(x) || !Number.isInteger(y)) return false;
  if (!worldSize) return false;
  if (x < 0 || y < 0 || x >= worldSize.width || y >= worldSize.height) return false;

  const grid = loadGrid(gridRelativePath);
  if (!grid) return true; // 无网格：仅边界约束。

  const tileSize =
    worldSize.tileSize && Number.isFinite(worldSize.tileSize) ? worldSize.tileSize : 8;
  const gx = Math.floor(x / tileSize);
  const gy = Math.floor(y / tileSize);
  if (gx < 0 || gy < 0 || gx >= grid.gridWidth || gy >= grid.gridHeight) return false;
  return grid.grid[gy]?.[gx] === 0;
}

/** 仅供测试：清空 walkable-grid 缓存。 */
export function resetWalkabilityCacheForTests(): void {
  cache = null;
  cacheKey = null;
}
