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

/** 拉取多图信息（幂等）；默认激活第一张图（若尚未设定），单图/多图世界都设置，
 * 以便 mapAssetUrls() 能取到当前图自带的 assets 路径（见下）。 */
export async function loadMapInfo(): Promise<void> {
  try {
    const res = await fetch("/api/maps");
    if (!res.ok) {
      info = null;
      publishDebug();
      return;
    }
    info = (await res.json()) as MultiMapInfo;
    if (!activeMapId) {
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

/**
 * 当前图资产 URL。
 *
 * 真值来源是当前图自带的 `assets.tmj`/`assets.background`（由生成器写 world.json 时
 * 按 bundle 实际磁盘布局逐图确定性写入，见 map.ts normalizeWorldToMaps /
 * build-world.mjs / structure-pipeline.mjs / quad-world-runner.mjs）——而不是
 * "世界有几张图"。二者曾被错误地等同：`multiMap = maps.length > 1`，但 chain-C /
 * structure-first 生成器无论几张图都把文件嵌套写在 map/<mapId>/ 下，
 * 一张图的 chain-C 世界仍是嵌套布局，此时用「单图→根路径」的旧启发式会 404。
 *
 * 旧版手写单图世界（world.json 无 maps[]）经 normalizeWorldToMaps 规整成一张
 * assets:{} 的合成图，没有 assets 字段 → 回退到 Phase 1 的根路径约定，行为不变。
 */
export function mapAssetUrls(): { tmj: string; background: string } {
  const active = getActiveMap();
  if (active?.assets?.tmj && active?.assets?.background) {
    return { tmj: `/assets/${active.assets.tmj}`, background: `/assets/${active.assets.background}` };
  }
  return { tmj: "/assets/map/06-final.tmj", background: "/assets/map/06-background.png" };
}
