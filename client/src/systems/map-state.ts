// client/src/systems/map-state.ts
// WX-MAP-REQ-005 — 客户端多图状态（当前图 + 图列表 + 连接图）。
// 单图世界（/api/maps 返回 1 张图）→ isMultiMap()=false，资产用根路径，行为与 Phase 1 一致。

import type { MultiMapInfo, MapSummary, MapEdge } from "../types/api";

let info: MultiMapInfo | null = null;
let activeMapId: string | null = null;

// 跨「整页重载」保留当前图（travel 用整页重载重建场景，避免 Phaser 场景重启导致 EventBus 监听泄漏）。
const STORAGE_KEY = "wx_active_map";
function persistActive(id: string | null): void {
  try {
    if (id) sessionStorage.setItem(STORAGE_KEY, id);
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // sessionStorage 不可用时忽略（退化为默认首图）。
  }
}
function restoreActive(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function publishDebug(): void {
  if (typeof window === "undefined") return;
  (window as unknown as { __WX_MAP__?: unknown }).__WX_MAP__ = {
    multiMap: isMultiMap(),
    activeMapId,
    maps: getMaps().map((m) => m.id),
  };
}

/** 拉取多图信息（幂等）；多图时默认激活第一张（若尚未设定）。 */
export async function loadMapInfo(): Promise<void> {
  try {
    const res = await fetch("/api/maps");
    if (!res.ok) {
      info = null;
      publishDebug();
      return;
    }
    info = (await res.json()) as MultiMapInfo;
    if (info.multiMap && !activeMapId) {
      const restored = restoreActive();
      const valid = restored && info.maps.some((m) => m.id === restored);
      activeMapId = valid ? restored : info.maps[0]?.id ?? null;
    }
  } catch {
    info = null;
  }
  publishDebug();
}

export function isMultiMap(): boolean {
  return !!info?.multiMap;
}

export function getMaps(): MapSummary[] {
  return info?.maps ?? [];
}

export function getMapGraph(): MapEdge[] {
  return info?.mapGraph ?? [];
}

export function getActiveMapId(): string | null {
  return activeMapId;
}

export function setActiveMapId(id: string): void {
  activeMapId = id;
  persistActive(id);
  publishDebug();
}

export function getActiveMap(): MapSummary | null {
  return getMaps().find((m) => m.id === activeMapId) ?? null;
}

/** 当前图的出边（用于渲染边缘门）。 */
export function outgoingEdges(): MapEdge[] {
  return getMapGraph().filter((e) => e.fromMapId === activeMapId);
}

/** 当前图资产 URL：多图按 mapId 子目录，单图用根路径（不破坏 Phase 1）。 */
export function mapAssetUrls(): { tmj: string; background: string } {
  if (isMultiMap() && activeMapId) {
    return {
      tmj: `/assets/map/${activeMapId}/06-final.tmj`,
      background: `/assets/map/${activeMapId}/06-background.png`,
    };
  }
  return { tmj: "/assets/map/06-final.tmj", background: "/assets/map/06-background.png" };
}
