// server/src/api/routes/relationships.ts — 活小镇第二步·关系图只读端点（WX-REL-REQ-005 / spec/020）。
//   GET /api/relationships -> 全量边 [{from,to,affinity,familiarity,label,labelIsFixed}]
//
// 模块加载时（供 server/src/index.ts import 一次）向既有 appContext.eventBus 注册
// relationship-listener 的 "tick_events" 订阅——不改 index.ts 之外的任何禁区文件。
// 门控 WX_AGENT_BRAIN!=="1" 时：不播种、不扫描，直接返回空数组（不是 500）。

import { Router } from "express";
import type { Request, Response } from "express";
import { appContext } from "../../services/app-context.js";
import { getAllRelationships, seedFromWorldConfig } from "../../store/relationship-store.js";
import {
  registerRelationshipListener,
  scanAndApplyNewEvents,
  isRelationshipSystemEnabled,
} from "../../simulation/relationship-listener.js";

const router = Router();

// 模块级、幂等：多次 import 同一模块（Node ESM 模块缓存）只注册一次监听器。
registerRelationshipListener(appContext.eventBus);

let seededForWorldDir: string | undefined;

function ensureSeeded(): void {
  const worldDir = appContext.getWorldDir();
  if (!worldDir || seededForWorldDir === worldDir) return;
  seedFromWorldConfig(worldDir, appContext.worldManager?.getCurrentTime?.());
  seededForWorldDir = worldDir;
}

// GET /api/relationships
router.get("/relationships", (_req: Request, res: Response) => {
  if (!isRelationshipSystemEnabled()) {
    res.json([]);
    return;
  }

  ensureSeeded();
  scanAndApplyNewEvents();

  const edges = getAllRelationships().map((r) => ({
    from: r.fromId,
    to: r.toId,
    affinity: r.affinity,
    familiarity: r.familiarity,
    label: r.label,
    labelIsFixed: r.labelIsFixed,
  }));
  res.json(edges);
});

export default router;

/** 供测试重置模块级播种标记（生产代码不调用）。 */
export function __resetSeedCacheForTests(): void {
  seededForWorldDir = undefined;
}
