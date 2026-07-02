// server/src/services/vendor-restock.ts — Phase 15 商贩按游戏日补货（WX-ECON-REQ-009）。
// 命令 + 纯规则（core/economy.resolveRestock）+ 单事务 + 领域事件（vendor_restocked）。
// 只在**跨游戏日边界**（simulateTick 检出 didAdvanceDay）被调用；对每个商贩每种货回补已售存量 1（钳 ≤ seed）。
// 无售出（qty==seed_qty）→ resolveRestock 返回原值 → 该货零事件零变化 → 基线（不跨日/无购买）零动作。
// 存量在 vendor_stock 表（含 seed_qty）→ 重启恢复天然成立。守 WX-SEC-REQ-001：LLM 不参与、不改状态。

import { getDb } from "../store/db.js";
import { getAllVendorStock, setVendorGoodQty } from "../store/economy-store.js";
import { appendEvent } from "../store/event-store.js";
import { resolveRestock } from "../core/economy.js";
import { generateId } from "../utils/id-generator.js";
import type { GameTime } from "../types/index.js";

export interface StepVendorRestockResult {
  restocks: Array<{ npcId: string; goodId: string; qtyBefore: number; qtyAfter: number }>;
}

/**
 * WX-ECON-REQ-009 — 对全部商贩执行一轮"跨日补货"。gameTime 为回补发生的（新）游戏日。
 * 每种货在单事务内：新存量 = resolveRestock(qty, seedQty)；若有变化则更新 qty + 追加
 * vendor_restocked 事件（data 含 npcId/goodId/qtyBefore/qtyAfter）；无变化则不写、不发事件。
 */
export function stepVendorRestock(gameTime: GameTime): StepVendorRestockResult {
  const restocks: StepVendorRestockResult["restocks"] = [];
  const stock = getAllVendorStock();

  const tx = getDb().transaction(() => {
    for (const row of stock) {
      const qtyBefore = row.qty;
      const qtyAfter = resolveRestock(qtyBefore, row.seedQty);
      if (qtyAfter === qtyBefore) continue; // 无售出 / 已满 → 零动作、零事件。
      setVendorGoodQty(row.npcId, row.goodId, qtyAfter);
      appendEvent({
        id: generateId(),
        gameDay: gameTime.day,
        gameTick: gameTime.tick,
        type: "vendor_restocked",
        actorId: row.npcId,
        location: "",
        data: { npcId: row.npcId, goodId: row.goodId, qtyBefore, qtyAfter },
        tags: ["economy", "restock"],
      });
      restocks.push({ npcId: row.npcId, goodId: row.goodId, qtyBefore, qtyAfter });
    }
  });
  tx();

  return { restocks };
}
