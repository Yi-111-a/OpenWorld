import { describe, it, expect } from "vitest";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

// WX-AUTO-REQ-003 / WX-AUTO-AC-003 — 自主需求步接入实时 simulateTick：
// 满值零动作（不污染基线）；低体力 NPC 自主买/用并恢复；被控排除。
// 用 world.modules.db 的同一 :memory: 句柄直接播种/查询（与引擎内部读写同一 db 实例）。

const BUYER = "xiaoli";
const SELLER = "laozhang";

function autonomyEvents(db: any): Array<{ type: string; actor_id: string; tags: string }> {
  return (db.getDb().prepare(`SELECT type, actor_id, tags FROM events`).all() as Array<{ type: string; actor_id: string; tags: string }>)
    .filter((e) => {
      try { return (JSON.parse(e.tags) as string[]).includes("autonomy"); } catch { return false; }
    });
}

function rawStamina(db: any, id: string): number | null {
  const row = db.getDb().prepare(`SELECT stamina FROM character_needs WHERE character_id=?`).get(id) as { stamina: number } | undefined;
  return row?.stamina ?? null;
}

describe("自主需求步接入 simulateTick", () => {
  it("满值 / 无需求 → 跑 tick 不产生 autonomy 事件（基线不被污染）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      await world.engine.simulateTick();
      await world.engine.simulateTick();
      expect(autonomyEvents(world.modules.db)).toHaveLength(0);
    } finally {
      world.teardown();
    }
  });

  it("低体力 NPC（有金币 + 同图食摊）→ 自主买并用，体力回升、autonomy 事件落库", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const db = world.modules.db.getDb();
      // 播种：买家钱包、卖家食摊、买家低体力（同一 db 句柄，引擎随后读到）。
      db.prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run(BUYER, 500);
      db.prepare(
        `INSERT OR IGNORE INTO vendor_stock (npc_id, good_id, name, kind, unit_price, qty, occupation) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(SELLER, "test_bun", "炊饼", "consumable", 3, 20, "食摊");
      db.prepare(`INSERT OR REPLACE INTO character_needs (character_id, hp, stamina, updated_tick) VALUES (?, ?, ?, ?)`).run(BUYER, 100, 30, 0);

      // 跑若干 tick：第一拍买、之后用 → 体力回升。
      for (let i = 0; i < 4; i++) await world.engine.simulateTick();

      const auto = autonomyEvents(world.modules.db);
      // 买家自主买（npc_goods_sold + autonomy）与用（item_used + autonomy）都应出现。
      expect(auto.some((e) => e.type === "npc_goods_sold" && e.actor_id === BUYER)).toBe(true);
      expect(auto.some((e) => e.type === "item_used" && e.actor_id === BUYER)).toBe(true);
      // 体力被用物恢复（高于初始 30）。
      expect(rawStamina(world.modules.db, BUYER)!).toBeGreaterThan(30);
      // 金币因购买而减少。
      const gold = (db.prepare(`SELECT gold FROM character_wallets WHERE character_id=?`).get(BUYER) as { gold: number }).gold;
      expect(gold).toBeLessThan(500);
    } finally {
      world.teardown();
    }
  });

  it("被控的低体力 NPC → 不被自主处理（无 autonomy 事件）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const db = world.modules.db.getDb();
      db.prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run(BUYER, 500);
      db.prepare(
        `INSERT OR IGNORE INTO vendor_stock (npc_id, good_id, name, kind, unit_price, qty, occupation) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(SELLER, "test_bun", "炊饼", "consumable", 3, 20, "食摊");
      db.prepare(`INSERT OR REPLACE INTO character_needs (character_id, hp, stamina, updated_tick) VALUES (?, ?, ?, ?)`).run(BUYER, 100, 20, 0);

      // 接管买家 → 自主逻辑应排除它。
      world.modules.controlManager.controlCharacter(world.characterManager, BUYER);
      for (let i = 0; i < 3; i++) await world.engine.simulateTick();

      const auto = autonomyEvents(world.modules.db);
      expect(auto.some((e) => e.actor_id === BUYER)).toBe(false);
    } finally {
      world.teardown();
    }
  });
});
