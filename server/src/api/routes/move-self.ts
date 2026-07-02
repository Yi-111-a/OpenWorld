// server/src/api/routes/move-self.ts
// WX-MOVE-REQ-004 — 被控角色权威位置同步：POST /api/move-self { characterId, x, y }
//
// 服务端校验路径（玩家输入不被旁路，守 WX-SEC-REQ-001）：
//   1. characterId 必须存在（否则 404）
//   2. 该角色必须处于被控状态（否则 409）——只有被控角色由玩家同步位置
//   3. x,y 必须是整数（否则 400）
//   4. 坐标必须 walkable + 在边界内（否则 422，保留上一个合法坐标，不落库）
// 通过后才写入权威坐标。
//
// 多地图（WX-MAP-REQ-*）：第 4 步必须用角色**当前所在图**的 worldSize + walkable-grid（每张图
// 尺寸/布局都不同），不能用全局静态值——全局值对多地图世界本就推不出来（详见 walkability.ts 顶部
// 说明），过去这曾导致多地图世界下 /api/move-self 对几乎所有坐标恒 422。

import { Router } from "express";
import type { Request, Response } from "express";
import { appContext } from "../../services/app-context.js";
import {
  getControlledBy,
  setCharacterPosition,
  getCharacterPosition,
  getCharacterMapId,
} from "../../store/character-state-store.js";
import { isPixelWalkable } from "../walkability.js";

const router = Router();

// POST /api/move-self
router.post("/move-self", (req: Request, res: Response) => {
  const body = req.body ?? {};
  const { characterId, x, y } = body;

  if (typeof characterId !== "string" || characterId.trim().length === 0) {
    return res.status(400).json({ error: "characterId (non-empty string) is required" });
  }

  // 角色存在性
  try {
    appContext.characterManager.getProfile(characterId);
  } catch {
    return res.status(404).json({ error: "Character not found" });
  }

  // 仅被控角色可由玩家同步位置
  if (!getControlledBy(characterId)) {
    return res.status(409).json({ error: "Character is not under player control" });
  }

  if (!Number.isInteger(x) || !Number.isInteger(y)) {
    return res.status(400).json({ error: "x and y must be integers" });
  }

  // 角色当前所在图（单图世界/未设置 → null）→ 该图专属 worldSize + walkable-grid 相对路径；
  // 取不到（图不存在/单图世界）时退回全局静态值（旧行为，单图世界与既有测试零回归）。
  const mapId = getCharacterMapId(characterId);
  const mapConfig = mapId ? appContext.worldManager.getMapById(mapId) : undefined;
  const worldSize = mapConfig?.worldSize ?? appContext.worldManager.getWorldSize();
  const gridPath = mapConfig?.assets.walkableGrid;

  if (!isPixelWalkable(x, y, worldSize, gridPath)) {
    const current = getCharacterPosition(characterId);
    return res.status(422).json({
      error: "Target position is not walkable or out of bounds",
      position: current, // 保留上一个合法坐标
    });
  }

  setCharacterPosition(characterId, x, y);
  res.json({ ok: true, characterId, x, y });
});

export default router;
