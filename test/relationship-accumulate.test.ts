// test/relationship-accumulate.test.ts
// WX-REL-REQ-003 / WX-REL-AC-003 — 事件驱动累积：双路径（tick_events 订阅 + 水位线扫描）+ 门控 + 去重 + 每日封顶。

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initDatabase, closeDb, getDb } from "../server/src/store/db.js";
import { appendEvent } from "../server/src/store/event-store.js";
import { generateId } from "../server/src/utils/id-generator.js";
import { getRelationship } from "../server/src/store/relationship-store.js";
import {
  registerRelationshipListener,
  scanAndApplyNewEvents,
  applyEventForRelationships,
  __resetListenerRegistrationForTests,
} from "../server/src/simulation/relationship-listener.js";
import type { SimulationEvent } from "../server/src/types/index.js";

let dbPath: string;
const ORIGINAL_GATE = process.env.WX_AGENT_BRAIN;

beforeEach(() => {
  dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wx-rel-acc-")), "state.db");
  initDatabase(dbPath);
  __resetListenerRegistrationForTests();
});

afterEach(() => {
  closeDb();
  try {
    fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  } catch {
    /* best effort */
  }
  if (ORIGINAL_GATE === undefined) delete process.env.WX_AGENT_BRAIN;
  else process.env.WX_AGENT_BRAIN = ORIGINAL_GATE;
});

function dialogueCompleteEvent(a: string, b: string, day = 1, tick = 0): SimulationEvent {
  return {
    id: generateId(),
    gameDay: day,
    gameTick: tick,
    type: "dialogue",
    actorId: a,
    targetId: b,
    location: "main_area",
    data: { conversationId: `${a}_${b}_${tick}`, phase: "complete", turns: [], turnIndexStart: 0, isFinal: true, participants: [a, b] },
    tags: ["dialogue"],
  };
}

function combatAttackEvent(attacker: string, victim: string, day = 1, tick = 0): SimulationEvent {
  return {
    id: generateId(),
    gameDay: day,
    gameTick: tick,
    type: "combat_attack",
    actorId: attacker,
    targetId: victim,
    location: "main_area",
    data: { attackerId: attacker, targetId: victim, damage: 10, targetHpBefore: 50, targetHpAfter: 40, defeated: false },
    tags: ["combat"],
  };
}

describe("门控关（默认）— 零查询零写入", () => {
  it("emit tick_events 携带 dialogue complete 事件 → relationships 表零行", () => {
    delete process.env.WX_AGENT_BRAIN;
    const bus = new EventEmitter();
    registerRelationshipListener(bus);
    const ev = dialogueCompleteEvent("a", "b");
    appendEvent(ev);
    bus.emit("tick_events", { gameTime: { day: 1, tick: 0 }, events: [ev] });

    expect(getRelationship("a", "b").affinity).toBe(0);
    expect(getRelationship("b", "a").affinity).toBe(0);
  });

  it("scanAndApplyNewEvents() 返回 processed:0 且不查询/不写入", () => {
    delete process.env.WX_AGENT_BRAIN;
    appendEvent(dialogueCompleteEvent("a", "b"));
    const result = scanAndApplyNewEvents();
    expect(result).toEqual({ processed: 0 });
    expect(getRelationship("a", "b").affinity).toBe(0);
  });

  it("applyEventForRelationships 直接调用也短路（门控关）", () => {
    delete process.env.WX_AGENT_BRAIN;
    const ev = dialogueCompleteEvent("a", "b");
    appendEvent(ev);
    applyEventForRelationships(ev);
    expect(getRelationship("a", "b").affinity).toBe(0);
  });
});

describe("门控开 — tick_events 路径", () => {
  beforeEach(() => {
    process.env.WX_AGENT_BRAIN = "1";
  });

  it("一次 dialogue complete 事件（a,b）→ 双向 affinity+2, familiarity+1", () => {
    const bus = new EventEmitter();
    registerRelationshipListener(bus);
    const ev = dialogueCompleteEvent("a", "b");
    appendEvent(ev);
    bus.emit("tick_events", { gameTime: { day: 1, tick: 0 }, events: [ev] });

    expect(getRelationship("a", "b")).toMatchObject({ affinity: 2, familiarity: 1 });
    expect(getRelationship("b", "a")).toMatchObject({ affinity: 2, familiarity: 1 });
  });

  it("同一事件不会被 tick_events + 水位线扫描重复应用（去重）", () => {
    const bus = new EventEmitter();
    registerRelationshipListener(bus);
    const ev = dialogueCompleteEvent("a", "b");
    appendEvent(ev);
    bus.emit("tick_events", { gameTime: { day: 1, tick: 0 }, events: [ev] });
    expect(getRelationship("a", "b").affinity).toBe(2);

    // 再跑一次水位线扫描：同一事件已处理过，数值不应再变化。
    scanAndApplyNewEvents();
    expect(getRelationship("a", "b").affinity).toBe(2);
  });
});

describe("门控开 — 水位线扫描路径（覆盖玩家附身期间的命令端点事件）", () => {
  beforeEach(() => {
    process.env.WX_AGENT_BRAIN = "1";
  });

  it("直接写入 events 表的 combat_attack（不经 tick_events，模拟 /api/attack 行为）→ 扫描后受害者对攻击者 -40/+2", () => {
    // 模拟 combat-service.attack()：只 appendEvent，不 emit tick_events（与真实 /api/attack 一致）。
    const ev = combatAttackEvent("attacker_1", "victim_1");
    appendEvent(ev);

    const result = scanAndApplyNewEvents();
    expect(result.processed).toBeGreaterThanOrEqual(1);

    expect(getRelationship("victim_1", "attacker_1")).toMatchObject({ affinity: -40, familiarity: 2 });
    // 声望不对称：attacker 对 victim 无变化（单向）。
    expect(getRelationship("attacker_1", "victim_1")).toMatchObject({ affinity: 0, familiarity: 0 });
  });

  it("直接写入 events 表的 npc_goods_sold（模拟 /api/buy，玩家附身购买）→ 扫描后双向 affinity+1", () => {
    const ev: SimulationEvent = {
      id: generateId(),
      gameDay: 1,
      gameTick: 0,
      type: "npc_goods_sold",
      actorId: "buyer_1",
      targetId: "seller_1",
      location: "market",
      data: { goodId: "g1", name: "布", kind: "misc", qty: 1, unitPrice: 5, totalPrice: 5, goldBefore: 100, goldAfter: 95, vendorQtyAfter: 9 },
      tags: ["economy", "trade"],
    };
    appendEvent(ev);
    scanAndApplyNewEvents();
    expect(getRelationship("buyer_1", "seller_1")).toMatchObject({ affinity: 1 });
    expect(getRelationship("seller_1", "buyer_1")).toMatchObject({ affinity: 1 });
  });

  it("直接写入 events 表的 dialogue complete（模拟 /api/player-dialogue/end，玩家附身对话）→ 扫描后计入", () => {
    const ev = dialogueCompleteEvent("player_controlled_npc", "npc_target");
    appendEvent(ev); // 与 endPlayerDialogue 一致：只 appendEvent，不 emit tick_events。
    scanAndApplyNewEvents();
    expect(getRelationship("player_controlled_npc", "npc_target")).toMatchObject({ affinity: 2, familiarity: 1 });
  });

  it("水位线扫描只处理新增行（第二次调用零新增）", () => {
    appendEvent(dialogueCompleteEvent("x", "y"));
    const first = scanAndApplyNewEvents();
    expect(first.processed).toBe(1);
    const second = scanAndApplyNewEvents();
    expect(second.processed).toBe(0);
  });
});

describe("每对每日正向累积封顶", () => {
  beforeEach(() => {
    process.env.WX_AGENT_BRAIN = "1";
  });

  it("同一天连续 4 次 dialogue complete → affinity 止步 +6，familiarity 止步 +3", () => {
    for (let i = 0; i < 4; i++) {
      appendEvent(dialogueCompleteEvent("a", "b", 1, i));
    }
    scanAndApplyNewEvents();
    const ab = getRelationship("a", "b");
    expect(ab.affinity).toBe(6); // 4 * 2 = 8，封顶到 6
    expect(ab.familiarity).toBe(3); // 4 * 1 = 4，封顶到 3
  });

  it("跨日后封顶重置", () => {
    for (let i = 0; i < 4; i++) appendEvent(dialogueCompleteEvent("a", "b", 1, i));
    scanAndApplyNewEvents();
    expect(getRelationship("a", "b").affinity).toBe(6);

    appendEvent(dialogueCompleteEvent("a", "b", 2, 0));
    scanAndApplyNewEvents();
    expect(getRelationship("a", "b").affinity).toBe(8); // 6 + 2（第二天额度重新可用）
  });

  it("combat_attack（负向来源）不受每日封顶约束", () => {
    for (let i = 0; i < 3; i++) appendEvent(combatAttackEvent("attacker", "victim", 1, i));
    scanAndApplyNewEvents();
    expect(getRelationship("victim", "attacker").affinity).toBe(-100); // 3*-40=-120，钳到 -100（非每日封顶生效，是绝对值钳制）
  });
});

describe("标签变化产生 relationship_change 事件", () => {
  beforeEach(() => {
    process.env.WX_AGENT_BRAIN = "1";
  });

  it("熟识跨越阈值（11）→ 标签从陌生人变熟人，落一条 relationship_change", () => {
    // familiarity 每次对话 +1，需要 11 次对话跨越阈值（每日封顶 3，需多天）。
    let day = 1;
    for (let i = 0; i < 11; i++) {
      appendEvent(dialogueCompleteEvent("a", "b", day, i % 8));
      if ((i + 1) % 3 === 0) day++; // 避开每日封顶：每 3 次换一天
    }
    scanAndApplyNewEvents();
    const ab = getRelationship("a", "b");
    expect(ab.familiarity).toBeGreaterThan(10);
    expect(ab.label).toBe("熟人");

    const changeEvents = getDb()
      .prepare(`SELECT * FROM events WHERE type='relationship_change' AND actor_id='a' AND target_id='b'`)
      .all() as Array<{ data: string }>;
    expect(changeEvents.length).toBeGreaterThanOrEqual(1);
    const data = JSON.parse(changeEvents[0].data);
    expect(data).toMatchObject({ fromId: "a", toId: "b", newLabel: "熟人" });
  });
});
