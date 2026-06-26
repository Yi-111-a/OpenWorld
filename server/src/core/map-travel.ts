// server/src/core/map-travel.ts
// WX-MAP-REQ-004 — 跨图穿行的**纯**校验/落点解析（不触 DB/IO，便于单测）。
// MVP：仅被控角色可跨图；目标图须在连接图中与当前图相连；落点取目标图 portal（边缘门缺口中心）。

import type { MultiMapView, MapGraphEdge } from "../types/map.js";

export interface TravelResolution {
  ok: boolean;
  error?: string;
  toMapId?: string;
  landing?: { x: number; y: number };
  location?: string;
}

/** 找 from→to 的连接边（有向）。 */
export function findEdge(
  mapGraph: MapGraphEdge[],
  fromMapId: string | null,
  toMapId: string,
): MapGraphEdge | undefined {
  if (!fromMapId) return undefined;
  return mapGraph.find((e) => e.fromMapId === fromMapId && e.toMapId === toMapId);
}

export interface ResolveTravelParams {
  view: MultiMapView;
  currentMapId: string | null;
  toMapId: string;
  isControlled: boolean;
  /** 门方式（走到边缘 portal）。世界地图方式可省略；两种都要求目标图相连。 */
  viaPortal?: boolean;
}

export function resolveTravel(params: ResolveTravelParams): TravelResolution {
  const { view, currentMapId, toMapId, isControlled } = params;

  if (!isControlled) {
    return { ok: false, error: "仅被控角色可跨图穿行" };
  }
  const target = view.maps.find((m) => m.id === toMapId);
  if (!target) {
    return { ok: false, error: `目标图不存在：${toMapId}` };
  }
  if (currentMapId === toMapId) {
    return { ok: false, error: "已在目标图" };
  }
  const edge = findEdge(view.mapGraph, currentMapId, toMapId);
  if (!edge) {
    return { ok: false, error: `当前图与目标图未连通：${currentMapId} → ${toMapId}` };
  }

  // 落点：直接用目标图 portal（边缘门点，落在路网上、与路相连）。不再人工向内偏移——
  // 客户端到达后有短冷却忽略门近邻自动穿行（doorCooldownUntil），靠冷却而非偏移防"落点即弹回"。
  let landing = edge.toPortal ? { x: edge.toPortal.x, y: edge.toPortal.y } : undefined;
  if (!landing && target.mainAreaPoints.length > 0) {
    landing = { x: target.mainAreaPoints[0].x, y: target.mainAreaPoints[0].y };
  }
  if (!landing) {
    const w = target.worldSize?.width ?? 0;
    const h = target.worldSize?.height ?? 0;
    landing = { x: Math.round(w / 2), y: Math.round(h / 2) };
  }

  return { ok: true, toMapId, landing, location: "main_area" };
}
