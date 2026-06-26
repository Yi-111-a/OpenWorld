// server/src/types/map.ts
// WX-MAP-REQ-003 — 多地图数据模型 + 向后兼容规整。
//
// 一个世界 = 多张「场景图」(WorldMapConfig) + 一张「连接图」(MapGraphEdge[])。
// 旧单图世界（world.json 无 maps[]）由 normalizeWorldToMaps 规整为 maps:[一张]，旧世界零改动照跑。
// 连接图只表达「哪两张图相连 + 各自在哪条边」；门的像素坐标由生成阶段确定性落点写入
// fromPortal/toPortal（LLM 永不产坐标，守 WX-SEC-REQ-001）。

import type { LocationConfig, MainAreaPointConfig, WorldSizeConfig } from "./world.js";

export type PortalSide = "north" | "south" | "east" | "west";

export interface MapAssets {
  tmj?: string;
  background?: string;
  walkableGrid?: string;
}

/** 一张可渲染的场景图（本质即原单图世界的一份内容）。 */
export interface WorldMapConfig {
  id: string;
  name: string;
  locations: LocationConfig[];
  mainAreaPoints: MainAreaPointConfig[];
  worldSize: WorldSizeConfig | null;
  assets: MapAssets;
}

/** 图间一条有向连接（门）。坐标可缺省（设计阶段只有方向，生成阶段补 portal 坐标）。 */
export interface MapGraphEdge {
  fromMapId: string;
  toMapId: string;
  fromSide?: PortalSide;
  toSide?: PortalSide;
  name?: string;
  fromPortal?: { x: number; y: number };
  toPortal?: { x: number; y: number };
  cost?: number;
}

export interface MultiMapView {
  maps: WorldMapConfig[];
  mapGraph: MapGraphEdge[];
}

const DEFAULT_MAP_ID = "main";
const VALID_SIDES: ReadonlySet<string> = new Set(["north", "south", "east", "west"]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

function asLocations(value: unknown): LocationConfig[] {
  return Array.isArray(value) ? (value as LocationConfig[]) : [];
}

function asMainAreaPoints(value: unknown): MainAreaPointConfig[] {
  return Array.isArray(value) ? (value as MainAreaPointConfig[]) : [];
}

function asWorldSize(value: unknown): WorldSizeConfig | null {
  return isObject(value) ? (value as unknown as WorldSizeConfig) : null;
}

function asSide(value: unknown): PortalSide | undefined {
  return typeof value === "string" && VALID_SIDES.has(value) ? (value as PortalSide) : undefined;
}

function asPortal(value: unknown): { x: number; y: number } | undefined {
  if (!isObject(value)) return undefined;
  const { x, y } = value as { x?: unknown; y?: unknown };
  if (typeof x === "number" && typeof y === "number") return { x, y };
  return undefined;
}

function asAssets(value: unknown): MapAssets {
  if (!isObject(value)) return {};
  const out: MapAssets = {};
  if (typeof value.tmj === "string") out.tmj = value.tmj;
  if (typeof value.background === "string") out.background = value.background;
  if (typeof value.walkableGrid === "string") out.walkableGrid = value.walkableGrid;
  return out;
}

function normalizeOneMap(raw: unknown, index: number, fallbackName: string): WorldMapConfig {
  const obj = isObject(raw) ? raw : {};
  const id = asString(obj.id, `map_${index + 1}`);
  return {
    id,
    name: asString(obj.name, fallbackName || id),
    locations: asLocations(obj.locations),
    mainAreaPoints: asMainAreaPoints(obj.mainAreaPoints),
    worldSize: asWorldSize(obj.worldSize),
    assets: asAssets(obj.assets),
  };
}

function normalizeMapGraph(raw: unknown, validIds: ReadonlySet<string>): MapGraphEdge[] {
  if (!Array.isArray(raw)) return [];
  const edges: MapGraphEdge[] = [];
  for (const entry of raw) {
    if (!isObject(entry)) continue;
    const fromMapId = entry.fromMapId;
    const toMapId = entry.toMapId;
    if (typeof fromMapId !== "string" || typeof toMapId !== "string") continue;
    if (fromMapId === toMapId) continue; // 不允许自环
    if (!validIds.has(fromMapId) || !validIds.has(toMapId)) continue; // 不允许悬空端点
    const edge: MapGraphEdge = { fromMapId, toMapId };
    const fromSide = asSide(entry.fromSide);
    const toSide = asSide(entry.toSide);
    const fromPortal = asPortal(entry.fromPortal);
    const toPortal = asPortal(entry.toPortal);
    if (fromSide) edge.fromSide = fromSide;
    if (toSide) edge.toSide = toSide;
    if (typeof entry.name === "string") edge.name = entry.name;
    if (fromPortal) edge.fromPortal = fromPortal;
    if (toPortal) edge.toPortal = toPortal;
    if (typeof entry.cost === "number" && Number.isFinite(entry.cost)) edge.cost = entry.cost;
    edges.push(edge);
  }
  return edges;
}

/**
 * 把（可能是旧单图的）世界配置规整为 { maps[], mapGraph } 视图。
 * - 新版：raw.maps 为非空数组 → 逐图规整；mapGraph 过滤悬空/自环边。
 * - 旧版：无 maps[] → 用顶层 locations/mainAreaPoints/worldSize 包成 maps:[一张]，mapGraph 为空。
 * 纯函数：同输入同输出，不读 IO、不依赖挂钟/随机。
 */
export function normalizeWorldToMaps(raw: unknown): MultiMapView {
  const obj = isObject(raw) ? raw : {};
  const worldName = asString(obj.worldName, "");

  if (Array.isArray(obj.maps) && obj.maps.length > 0) {
    const maps = obj.maps.map((m, i) => normalizeOneMap(m, i, worldName));
    const validIds = new Set(maps.map((m) => m.id));
    return { maps, mapGraph: normalizeMapGraph(obj.mapGraph, validIds) };
  }

  // 旧单图：规整为一张图。
  const single: WorldMapConfig = {
    id: asString(obj.mapId, DEFAULT_MAP_ID),
    name: worldName || DEFAULT_MAP_ID,
    locations: asLocations(obj.locations),
    mainAreaPoints: asMainAreaPoints(obj.mainAreaPoints),
    worldSize: asWorldSize(obj.worldSize),
    assets: {},
  };
  return { maps: [single], mapGraph: [] };
}

/**
 * 连通性：把连接图当作**无向图**（门通常成对双向），判断从起始图能否到达所有图。
 * 0/1 张图恒为连通。
 */
export function isMapGraphConnected(
  mapIds: string[],
  edges: MapGraphEdge[],
  startId?: string,
): boolean {
  if (mapIds.length <= 1) return true;
  const adjacency = new Map<string, string[]>();
  for (const id of mapIds) adjacency.set(id, []);
  for (const edge of edges) {
    if (!adjacency.has(edge.fromMapId) || !adjacency.has(edge.toMapId)) continue;
    adjacency.get(edge.fromMapId)!.push(edge.toMapId);
    adjacency.get(edge.toMapId)!.push(edge.fromMapId);
  }
  const start = startId && adjacency.has(startId) ? startId : mapIds[0];
  const seen = new Set<string>([start]);
  const queue: string[] = [start];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const neighbor of adjacency.get(current) ?? []) {
      if (!seen.has(neighbor)) {
        seen.add(neighbor);
        queue.push(neighbor);
      }
    }
  }
  return seen.size === mapIds.length;
}
