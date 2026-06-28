// server/src/api/routes/travel.ts
// WX-MAP-REQ-004 — 多图穿行端点（挂载于 /api，见 index.ts）：
//   GET  /api/map/:mapId          -> 该图渲染数据（背景/walkable/regions/worldSize）+ 该图角色 + 出边
//   POST /api/travel { characterId, toMapId, viaPortal? } -> 被控角色跨图（权威落库）

import { Router } from "express";
import type { Request, Response } from "express";
import { appContext } from "../../services/app-context.js";
import {
  getControlledBy,
  getCharacterMapId,
  setCharacterPosition,
  updateCharacterState,
  getCharacterIdsByMap,
} from "../../store/character-state-store.js";
import { resolveTravel } from "../../core/map-travel.js";

const router = Router();

// GET /api/maps — 全部图（id/name/worldSize/资产路径）+ 连接图（含 portal 坐标）。
// 客户端据此渲染世界地图、边缘门、并按 mapId 加载资产。单图世界返回 1 张图。
router.get("/maps", (_req: Request, res: Response) => {
  const view = appContext.worldManager.getMultiMapView();
  res.json({
    multiMap: view.maps.length > 1,
    maps: view.maps.map((m) => ({ id: m.id, name: m.name, worldSize: m.worldSize, assets: m.assets })),
    mapGraph: view.mapGraph,
  });
});

// GET /api/map/:mapId
router.get("/map/:mapId", (req: Request, res: Response) => {
  const wm = appContext.worldManager;
  const mapId = String(req.params.mapId);
  const map = wm.getMapById(mapId);
  if (!map) {
    res.status(404).json({ error: `map not found: ${mapId}` });
    return;
  }
  const view = wm.getMultiMapView();
  res.json({
    map,
    characterIds: getCharacterIdsByMap(map.id),
    outgoing: view.mapGraph.filter((e) => e.fromMapId === map.id),
  });
});

// POST /api/travel
router.post("/travel", (req: Request, res: Response) => {
  const { characterId, toMapId, viaPortal } = req.body ?? {};
  if (typeof characterId !== "string" || characterId.trim().length === 0) {
    res.status(400).json({ error: "characterId (non-empty string) is required" });
    return;
  }
  if (typeof toMapId !== "string" || toMapId.trim().length === 0) {
    res.status(400).json({ error: "toMapId (non-empty string) is required" });
    return;
  }

  try {
    appContext.characterManager.getProfile(characterId);
  } catch {
    res.status(404).json({ error: "Character not found" });
    return;
  }

  const isControlled = !!getControlledBy(characterId);
  const currentMapId = getCharacterMapId(characterId);
  const view = appContext.worldManager.getMultiMapView();

  const result = resolveTravel({
    view,
    currentMapId,
    toMapId,
    isControlled,
    viaPortal: !!viaPortal,
  });
  if (!result.ok) {
    res.status(409).json({ ok: false, error: result.error });
    return;
  }

  // 权威落库：改 map_id + 落地坐标 + 进入目标图 main_area。
  updateCharacterState(characterId, {
    mapId: result.toMapId ?? null,
    location: result.location ?? "main_area",
    mainAreaPointId: null,
  });
  if (result.landing) {
    setCharacterPosition(characterId, result.landing.x, result.landing.y);
  }

  res.json({
    ok: true,
    characterId,
    fromMapId: currentMapId,
    toMapId: result.toMapId,
    landing: result.landing,
    location: result.location,
  });
});

export default router;
