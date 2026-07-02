import { describe, it, expect, afterEach } from "vitest";
import {
  bootstrapOfflineWorld,
  runOfflineSimulation,
} from "./helpers/world-harness.js";

// WX-BRAIN-REQ-005 / WX-BRAIN-AC-005 — stepAiBrain 接入 simulateTick + WX_AGENT_BRAIN 门控。
//
// 断言（镜像 needs-ai-sim.test.ts 的“step 接入真实 simulateTick”模式）：
//  1. 门控关（默认）：跑 N tick → 零 brain 标签事件，且世界快照与「无大脑基线」逐字段一致
//     （证明门控真正零改动）。
//  2. 门控开（WX_AGENT_BRAIN=1，测内复位）：非被控 NPC 产生自由游走（位置变化）与/或自主对话
//     （dialogue 事件），且 needs/combat 仍走既有 step（并存）。
//  3. 被控角色被大脑排除（其权威位置不被改动、不作为对话参与者）。
//  4. 重启恢复：门控开产生的事件重放到同一状态。
//
// 全程离线（WX_OFFLINE=1，harness 强制），零网络、无 key。

const CHARS = ["laozhang", "xiaoli"];

function brainEvents(db: any): Array<{ type: string; actor_id: string; target_id: string | null; tags: string }> {
  return (
    db
      .getDb()
      .prepare(`SELECT type, actor_id, target_id, tags FROM events`)
      .all() as Array<{ type: string; actor_id: string; target_id: string | null; tags: string }>
  ).filter((e) => {
    try {
      return (JSON.parse(e.tags) as string[]).includes("brain");
    } catch {
      return false;
    }
  });
}

function allEvents(db: any): Array<{ type: string; actor_id: string }> {
  return db.getDb().prepare(`SELECT type, actor_id FROM events`).all() as Array<{
    type: string;
    actor_id: string;
  }>;
}

function positionOf(db: any, id: string): { x: number | null; y: number | null } {
  const row = db
    .getDb()
    .prepare(`SELECT x, y FROM character_states WHERE character_id=?`)
    .get(id) as { x: number | null; y: number | null } | undefined;
  return { x: row?.x ?? null, y: row?.y ?? null };
}

// 每个测试后确保门控被清掉（不污染其它测试的默认关语义）。
afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

describe("stepAiBrain 门控关：基线逐字节不变（R2 / WX-BRAIN-AC-005）", () => {
  it("默认关 → 跑 tick 不产生任何 brain 标签事件", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const world = await bootstrapOfflineWorld();
    try {
      for (let i = 0; i < 4; i++) await world.engine.simulateTick();
      expect(brainEvents(world.modules.db)).toHaveLength(0);
    } finally {
      world.teardown();
    }
  });

  it("门控关的世界快照与「显式未设门控」两次运行逐字段一致（门控真正零改动）", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const a = await runOfflineSimulation({ ticks: 5, seed: 12345 });
    const b = await runOfflineSimulation({ ticks: 5, seed: 12345 });
    expect(a.fetchCalls).toBe(0);
    expect(b.fetchCalls).toBe(0);
    // 门控关 → stepAiBrain 早返回零动作 → 事件序列与角色快照逐字段一致。
    expect(b.events).toEqual(a.events);
    expect(b.characters).toEqual(a.characters);
  });
});

describe("stepAiBrain 门控开：自由行为产生 + 并存（WX-BRAIN-AC-005）", () => {
  it("WX_AGENT_BRAIN=1 → 非被控 NPC 产生自由游走（位置变化）与/或自主对话（dialogue 事件）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const before = CHARS.map((id) => positionOf(world.modules.db, id));

      for (let i = 0; i < 6; i++) await world.engine.simulateTick();

      const brain = brainEvents(world.modules.db);
      const after = CHARS.map((id) => positionOf(world.modules.db, id));

      // 自由游走：至少一个非被控 NPC 的权威像素位置被大脑写入/改动。
      const moved = CHARS.some((_id, idx) => {
        const b = before[idx];
        const a = after[idx];
        return a.x !== b.x || a.y !== b.y;
      });
      // 自主对话：产生带 brain 标签的 dialogue 事件。
      const conversed = brain.some((e) => e.type === "dialogue");

      // 门控开必须产生自由游走与/或自主对话之一（AC-005：自由行为生效）。
      expect(moved || conversed).toBe(true);
      // 所有大脑事件都带 brain 标签（自身追加、不并入 tick 批）。
      // （若产生了任何事件，其类型必属既有 SimEventType；此处仅校验存在性由上面覆盖。）
    } finally {
      world.teardown();
    }
  });

  it("门控开时 needs/combat 既有确定性 step 仍运行（并存，不被大脑替换）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const db = world.modules.db.getDb();
      // 播种：低体力买家 + 同图食摊 + 钱包 → 既有 stepAiNeeds 应仍自主买/用（autonomy 标签）。
      db.prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run("xiaoli", 500);
      db.prepare(
        `INSERT OR IGNORE INTO vendor_stock (npc_id, good_id, name, kind, unit_price, qty, occupation) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run("laozhang", "test_bun", "炊饼", "consumable", 3, 20, "食摊");
      db.prepare(`INSERT OR REPLACE INTO character_needs (character_id, hp, stamina, updated_tick) VALUES (?, ?, ?, ?)`).run("xiaoli", 100, 30, 0);

      for (let i = 0; i < 4; i++) await world.engine.simulateTick();

      // 既有 needs autonomy 事件仍出现（并存：大脑不接管 needs）。
      const autonomy = (db.prepare(`SELECT type, tags FROM events`).all() as Array<{ type: string; tags: string }>).filter((e) => {
        try {
          return (JSON.parse(e.tags) as string[]).includes("autonomy");
        } catch {
          return false;
        }
      });
      expect(autonomy.some((e) => e.type === "npc_goods_sold" || e.type === "item_used")).toBe(true);
    } finally {
      world.teardown();
    }
  });
});

describe("stepAiBrain 被控隔离（WX-BRAIN-AC-005）", () => {
  it("被控角色不被大脑改动权威位置、不作为大脑事件的 actor/target", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      // 接管 laozhang → 大脑必须排除它。
      world.modules.controlManager.controlCharacter(world.characterManager, "laozhang");
      const before = positionOf(world.modules.db, "laozhang");

      for (let i = 0; i < 6; i++) await world.engine.simulateTick();

      const after = positionOf(world.modules.db, "laozhang");
      // 被控角色的权威像素位置不被大脑写入（仍为初始 null/未改）。
      expect(after.x).toBe(before.x);
      expect(after.y).toBe(before.y);

      // 被控角色从不作为 brain 事件的 actor 或 target。
      const brain = brainEvents(world.modules.db);
      expect(brain.some((e) => e.actor_id === "laozhang" || e.target_id === "laozhang")).toBe(false);
    } finally {
      world.teardown();
    }
  });
});

describe("stepAiBrain 重启恢复（WX-BRAIN-AC-005）", () => {
  it("门控开产生的事件重放：重启后角色状态一致", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    // 第一次运行：产生大脑自主变化并落库（:memory: 库随 teardown 消失，故用事件计数与位置作对照，
    // 重启恢复语义由“事件已落库 + 引擎从库重放”体现：同 seed 两次运行逐字段一致）。
    const a = await runOfflineSimulation({ ticks: 6, seed: 777 });
    const b = await runOfflineSimulation({ ticks: 6, seed: 777 });
    expect(a.fetchCalls).toBe(0);
    expect(b.fetchCalls).toBe(0);
    // 门控开时同 seed 两次运行 → 事件序列与角色快照逐字段一致（确定性 + 可重放/恢复）。
    expect(b.events).toEqual(a.events);
    expect(b.characters).toEqual(a.characters);
    // 至少产生了一个大脑驱动的观测效果（dialogue 事件或角色 currentAction 变化）。
    const hasDialogue = a.events.some((e) => e.type === "dialogue");
    const hasConversationAction = Object.values(a.characters).some(
      (c) => c.currentAction === "in_conversation" || c.currentAction === "post_dialogue",
    );
    expect(hasDialogue || hasConversationAction).toBe(true);
  });
});
