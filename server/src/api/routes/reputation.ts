// server/src/api/routes/reputation.ts — Phase 8 声望可见端点（WX-REP-REQ-005/006）。挂载于 /api。
//   GET /api/reputation?holderId=&towardId=  -> { holderId, towardId, score, tier, label }
//   GET /api/reputation/:towardId            -> 所有 holder 对该 toward 的声望列表（可见用）
//
// 只读：声望的权威变化全在命令路径（买/卖/完成任务）的纯规则 + 单事务里发生（守 WX-SEC-REQ-001）。

import { Router } from "express";
import type { Request, Response } from "express";
import { getReputation, getReputationsToward } from "../../store/reputation-store.js";
import { reputationTier, reputationLabel } from "../../core/reputation.js";

const router = Router();

function describe(score: number) {
  const tier = reputationTier(score);
  return { score, tier, label: reputationLabel(tier) };
}

// GET /api/reputation?holderId=&towardId=
router.get("/reputation", (req: Request, res: Response) => {
  const holderId = typeof req.query.holderId === "string" ? req.query.holderId : "";
  const towardId = typeof req.query.towardId === "string" ? req.query.towardId : "";
  if (!holderId || !towardId) {
    res.status(400).json({ error: "holderId, towardId are required" });
    return;
  }
  res.json({ holderId, towardId, ...describe(getReputation(holderId, towardId)) });
});

// GET /api/reputation/:towardId  -> 所有人对该角色的声望
router.get("/reputation/:towardId", (req: Request, res: Response) => {
  const towardId = String(req.params.towardId);
  const list = getReputationsToward(towardId).map((r) => ({ holderId: r.holderId, ...describe(r.score) }));
  res.json({ towardId, reputations: list });
});

export default router;
