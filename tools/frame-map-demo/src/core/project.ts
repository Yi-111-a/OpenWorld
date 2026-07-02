// 项目状态与操作：创建中心 tile、方向/整圈扩展（去重）、序列化/反序列化。
// 纯函数（不触碰 DOM/图像字节）；图像打包由 UI/render 层处理。

import type { MapTile, Project, Overlap, Direction } from "./types";
import {
  tileKey, expansionTileInDirection, expansionTilesFrom, isOutwardExpansionTile,
} from "./geometry";
import { emptyFeather } from "./feather";

export const CENTER_ID = tileKey(0, 0);
export const DEFAULT_OVERLAP: Overlap = { horizontal: 0.15, vertical: 0.15 };

/** 新建项目：仅一个中心 tile（有图=complete；无图=empty，待上传中心图）。 */
export function createProject(centerImageUrl?: string): Project {
  const center: MapTile = {
    id: CENTER_ID, x: 0, y: 0, width: 1, height: 1,
    status: centerImageUrl ? "complete" : "empty",
    imageUrl: centerImageUrl, feather: emptyFeather(),
  };
  return { version: 1, overlap: { ...DEFAULT_OVERLAP }, tiles: [center] };
}

export function findTile(project: Project, id: string): MapTile | undefined {
  return project.tiles.find((t) => t.id === id);
}

function makeEmptyTile(x: number, y: number, width: number, height: number, sourceTileId: string): MapTile {
  return { id: tileKey(x, y), x, y, width, height, status: "empty", sourceTileId, feather: emptyFeather() };
}

/**
 * 单方向扩展：在 originId 外侧生成 1 个空 tile（若该位置已存在则不重复创建，返回 null）。
 * 返回 { project, added }。纯函数（返回新数组，不改入参）。
 */
export function expandInDirection(project: Project, originId: string, dir: Direction): { project: Project; added: MapTile | null } {
  const origin = findTile(project, originId);
  if (!origin || origin.status !== "complete") return { project, added: null };
  const spec = expansionTileInDirection(origin, dir, project.overlap.horizontal, project.overlap.vertical);
  const id = tileKey(spec.x, spec.y);
  if (project.tiles.some((t) => t.id === id)) return { project, added: null }; // 去重：同位置不重复
  const tile = makeEmptyTile(spec.x, spec.y, spec.width, spec.height, originId);
  return { project: { ...project, tiles: [...project.tiles, tile] }, added: tile };
}

/**
 * 整圈扩展：在 originId 外侧生成一圈空 tile（split=4/8/12；非中心强制 4 且只保留向外）。
 * 已存在位置跳过。返回 { project, added[] }。
 */
export function expandRing(project: Project, originId: string, split = 4): { project: Project; added: MapTile[] } {
  const origin = findTile(project, originId);
  if (!origin || origin.status !== "complete") return { project, added: [] };
  const isCenter = origin.id === CENTER_ID;
  const useSplit = isCenter ? split : 4; // 非中心强制 split=4（等价复刻 FrameRonin）
  const specs = expansionTilesFrom(origin, useSplit, project.overlap.horizontal, project.overlap.vertical);
  const filtered = isCenter ? specs : specs.filter((s) => isOutwardExpansionTile(origin, s));
  const existing = new Set(project.tiles.map((t) => t.id));
  const added: MapTile[] = [];
  for (const s of filtered) {
    const id = tileKey(s.x, s.y);
    if (existing.has(id)) continue;
    existing.add(id);
    added.push(makeEmptyTile(s.x, s.y, s.width, s.height, originId));
  }
  return { project: { ...project, tiles: [...project.tiles, ...added] }, added };
}

/** 给某 tile 挂上图像 → 置为 complete（不破坏其它 tile）。 */
export function completeTile(project: Project, id: string, imageUrl: string): Project {
  return {
    ...project,
    tiles: project.tiles.map((t) => (t.id === id ? { ...t, status: "complete", imageUrl } : t)),
  };
}

/** 卸载某 tile 图像 → 回到 empty（中心 tile 保留特殊性，但也允许换图）。 */
export function clearTileImage(project: Project, id: string): Project {
  return {
    ...project,
    tiles: project.tiles.map((t) => (t.id === id ? { ...t, status: "empty", imageUrl: undefined } : t)),
  };
}

export function setTileFeather(project: Project, id: string, feather: MapTile["feather"]): Project {
  return { ...project, tiles: project.tiles.map((t) => (t.id === id ? { ...t, feather } : t)) };
}

export function setOverlap(project: Project, overlap: Overlap): Project {
  return { ...project, overlap };
}

// —— 序列化（几何 + 羽化 + 状态；图像以 imagePath 引用，字节由 ZIP/dataURL 另存）——

export type SerializedTile = {
  id: string; x: number; y: number; width: number; height: number;
  status: "empty" | "complete";
  sourceTileId?: string;
  imagePath?: string; // ZIP 内相对路径，如 "images/0,0.png"
  feather: MapTile["feather"];
};
export type SerializedProject = { version: number; overlap: Overlap; tiles: SerializedTile[] };

/** 项目 → 纯 JSON 对象（不含图像字节）。imagePathFor 可选，把 tile → ZIP 内路径。 */
export function serializeProject(project: Project, imagePathFor?: (t: MapTile) => string | undefined): SerializedProject {
  return {
    version: project.version,
    overlap: project.overlap,
    tiles: project.tiles.map((t) => ({
      id: t.id, x: t.x, y: t.y, width: t.width, height: t.height,
      status: t.status, sourceTileId: t.sourceTileId,
      imagePath: imagePathFor ? imagePathFor(t) : undefined,
      feather: t.feather,
    })),
  };
}

/** 纯 JSON 对象 → 项目。resolveImage 可选，把 imagePath → 运行时 imageUrl。 */
export function deserializeProject(obj: SerializedProject, resolveImage?: (t: SerializedTile) => string | undefined): Project {
  const overlap = obj.overlap || DEFAULT_OVERLAP;
  const tiles: MapTile[] = (obj.tiles || []).map((t) => {
    const imageUrl = resolveImage ? resolveImage(t) : undefined;
    const feather = t.feather || emptyFeather();
    // 无图则回落为 empty（防止导入的 complete 但缺图的 tile）。
    const status: MapTile["status"] = imageUrl ? "complete" : "empty";
    return {
      id: t.id, x: t.x, y: t.y, width: t.width, height: t.height,
      status, sourceTileId: t.sourceTileId, imageUrl, feather,
    };
  });
  return { version: obj.version || 1, overlap, tiles };
}
