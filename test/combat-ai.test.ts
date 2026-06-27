import { describe, it, expect } from "vitest";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

// WX-COMBAT-REQ-003 / WX-COMBAT-AC-003 — AI 自主反击接入 simulateTick：
// 无来袭→零动作（基线不破）；被攻击的非被控 AI 反击攻击者；被控 AI 排除。
// 用 world.modules.db 同一 :memory: 句柄直接播种来袭事件/hp，并查询引擎内部 stepAiCombat 的结果。

const AGGRESSOR = "laozhang";
const VICTIM = "xiaoli";

function combatEvents(db: any): Array<{ actor_id: string; target_id: string; data: string }> {
  return db.getDb().prepare(`SELECT actor_id, target_id, data FROM events WHERE type='combat_attack'`).all() as Array<{ actor_id: string; target_id: string; data: string }>;
}

function seedIncomingAttack(world: any, aggressor: string, victim: string, victimHp: number) {
  const db = world.modules.db.getDb();
  const t = world.worldManager.getCurrentTime();
  // 受害者当前 hp（确保存活）。
  db.prepare(`INSERT OR REPLACE INTO character_needs (character_id, hp, stamina, updated_tick) VALUES (?, ?, ?, ?)`).run(victim, victimHp, 100, 0);
  // 一条"现在"的来袭事件（aggressor → victim）。
  db.prepare(
    `INSERT INTO events (id, game_day, game_tick, type, actor_id, target_id, location, data, tags) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `seed_atk_${t.day}_${t.tick}`,
    t.day,
    t.tick,
    "combat_attack",
    aggressor,
    victim,
    "main_area",
    JSON.stringify({ attackerId: aggressor, targetId: victim, damage: 20, targetHpBefore: victimHp + 20, targetHpAfter: victimHp, defeated: false }),
    JSON.stringify(["combat"]),
  );
}

describe("AI 自主反击接入 simulateTick", () => {
  it("无来袭 → 跑 tick 不产生 combat_attack（基线不被污染）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      await world.engine.simulateTick();
      await world.engine.simulateTick();
      expect(combatEvents(world.modules.db)).toHaveLength(0);
    } finally {
      world.teardown();
    }
  });

  it("被攻击的非被控 AI → 反击攻击者（combat_attack actor=受害者），攻击者 hp 减", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      seedIncomingAttack(world, AGGRESSOR, VICTIM, 80);
      await world.engine.simulateTick();

      const retaliations = combatEvents(world.modules.db).filter((e) => e.actor_id === VICTIM && e.target_id === AGGRESSOR);
      expect(retaliations.length).toBeGreaterThanOrEqual(1);
      // 攻击者 hp 被反击削减（从满值 100 降到 80）。
      const aggHp = (world.modules.db.getDb().prepare(`SELECT hp FROM character_needs WHERE character_id=?`).get(AGGRESSOR) as { hp: number } | undefined)?.hp;
      expect(aggHp).toBe(80);
    } finally {
      world.teardown();
    }
  });

  it("被控的受害 AI → 不自主反击（无 actor=受害者 的 combat_attack）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      seedIncomingAttack(world, AGGRESSOR, VICTIM, 80);
      world.modules.controlManager.controlCharacter(world.characterManager, VICTIM);
      await world.engine.simulateTick();

      const retaliations = combatEvents(world.modules.db).filter((e) => e.actor_id === VICTIM);
      expect(retaliations).toHaveLength(0);
    } finally {
      world.teardown();
    }
  });

  it("攻击者已被击败 → 不反击（攻击空目标被规则拒绝）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      seedIncomingAttack(world, AGGRESSOR, VICTIM, 80);
      // 攻击者已倒下（hp=0）→ 受害者反击会被 target_defeated 规则拒绝 → 无反击事件。
      world.modules.db.getDb().prepare(`INSERT OR REPLACE INTO character_needs (character_id, hp, stamina, updated_tick) VALUES (?, ?, ?, ?)`).run(AGGRESSOR, 0, 100, 0);
      await world.engine.simulateTick();
      const retaliations = combatEvents(world.modules.db).filter((e) => e.actor_id === VICTIM);
      expect(retaliations).toHaveLength(0);
    } finally {
      world.teardown();
    }
  });
});
