// test/brain-event-compat.test.ts — WX-BRAIN-REQ-006 / WX-BRAIN-AC-006 / WX-BRAIN-TEST-006.
//
// The free-agent brain must NOT introduce any new client-facing event type:
// every event it emits (via the intent→command bridge) must already be a member
// of the existing `SimEventType` union, and it must not add any *required* new
// field to the event row shape. This keeps existing Phaser clients working
// unchanged — new information is only ever additive (optional data/tags).
//
// This is the dedicated home for the event backward-compatibility assertion
// named by spec/014 TEST-006. It exercises every state-changing brain intent
// and proves the emitted event types are a subset of the frozen union.
//
// Offline-safe; server modules imported dynamically AFTER bootstrapOfflineWorld()
// chdir's into server/ (see MEMORY: harness tests must not static-import server).

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { bootstrapOfflineWorld, type OfflineWorld, REPO_ROOT } from "./helpers/world-harness.js";

type BridgeContext = import("../server/src/agent-brain/bridge/index.js").BridgeContext;
let dispatchIntent: typeof import("../server/src/agent-brain/bridge/index.js").dispatchIntent;

// The complete, frozen SimEventType union (server/src/types/simulation.ts).
// Kept as an explicit runtime set so this test fails loudly if the brain ever
// emits a type outside it, OR if someone adds a brain-only type without updating
// the shared union the client consumes.
const SIM_EVENT_TYPES = new Set<string>([
  "action_start",
  "action_end",
  "movement",
  "dialogue",
  "relationship_change",
  "memory_formed",
  "emotion_shift",
  "world_state_change",
  "event_triggered",
  "diary_entry",
  "daily_plan",
  "reflection",
  "npc_goods_sold",
  "npc_goods_bought",
  "item_used",
  "quest_accepted",
  "quest_completed",
  "reputation_changed",
  "combat_attack",
]);

// The columns an existing client relies on. The brain may add optional data/tags
// but must not require any new column.
const REQUIRED_EVENT_COLUMNS = ["id", "type", "actor_id", "target_id", "data", "tags"];

async function loadBridge(w: OfflineWorld) {
  const serverUrl = (rel: string) =>
    pathToFileURL(path.join(REPO_ROOT, "server", "src", rel)).href;
  ({ dispatchIntent } = await import(serverUrl("agent-brain/bridge/index.ts")));
  const appCtx = (await import(serverUrl("services/app-context.ts"))).appContext;
  appCtx.worldManager = w.worldManager;
  appCtx.characterManager = w.characterManager;
}

const A = "xiaoli";
const B = "laozhang";
const MAP = "town";

let world: OfflineWorld;
let ctx: BridgeContext;

function db() {
  return world.modules.db.getDb();
}
function eventRows(): Array<Record<string, unknown>> {
  return db().prepare(`SELECT * FROM events ORDER BY rowid`).all() as Array<Record<string, unknown>>;
}
function setMap(id: string, mapId: string | null): void {
  db().prepare(`UPDATE character_states SET map_id=? WHERE character_id=?`).run(mapId, id);
}
function seedQuest(id: string, giverId: string, type: string, itemName: string): void {
  db()
    .prepare(
      `INSERT OR IGNORE INTO quests
       (id, giver_id, type, item_name, target_id, title, description, reward_gold, reward_items, memory_source_id, created_day, created_tick)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, giverId, type, itemName, null, "测试任务", "描述", 20, "[]", null, 1, 0);
  db()
    .prepare(`INSERT OR IGNORE INTO quest_progress (quest_id, receiver_id, status) VALUES (?, ?, 'offered')`)
    .run(id, A);
}

beforeEach(async () => {
  world = await bootstrapOfflineWorld();
  await loadBridge(world);
  ctx = {
    characterId: A,
    characterManager: world.characterManager,
    worldManager: world.worldManager,
    dialogueGenerator: world.dialogueGenerator,
  };
  setMap(A, MAP);
  setMap(B, MAP);
});

afterEach(() => {
  world.teardown();
});

describe("WX-BRAIN-REQ-006 — brain events are backward-compatible with existing clients", () => {
  it("exercising every state-changing brain intent emits only existing SimEventType values", () => {
    // buy → npc_goods_sold (+ possible reputation_changed)
    db().prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run(A, 100);
    db().prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run(B, 0);
    db()
      .prepare(`INSERT OR IGNORE INTO vendor_stock (npc_id, good_id, name, kind, unit_price, qty, occupation) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(B, "tea", "茶", "consumable", 5, 10, "茶摊");
    dispatchIntent({ kind: "buy", npcId: B, goodId: "tea", qty: 1 }, ctx);

    // use_item → item_used
    db()
      .prepare(`INSERT OR IGNORE INTO inventory_items (id, owner_id, item_kind, name, qty) VALUES (?, ?, ?, ?, ?)`)
      .run("inv1", A, "consumable", "炊饼", 2);
    db().prepare(`INSERT OR REPLACE INTO character_needs (character_id, hp, stamina, updated_tick) VALUES (?, ?, ?, ?)`).run(A, 100, 40, 0);
    dispatchIntent({ kind: "use_item", itemName: "炊饼", itemKind: "consumable" }, ctx);

    // accept_quest → quest_accepted ; complete_quest → quest_completed
    seedQuest("qc1", B, "fetch", "灯笼");
    dispatchIntent({ kind: "accept_quest", questId: "qc1" }, ctx);
    db()
      .prepare(`INSERT OR IGNORE INTO inventory_items (id, owner_id, item_kind, name, qty) VALUES (?, ?, ?, ?, ?)`)
      .run("inv_lantern", A, "misc", "灯笼", 1);
    dispatchIntent({ kind: "complete_quest", questId: "qc1" }, ctx);

    // start_conversation + say → dialogue
    dispatchIntent({ kind: "start_conversation", targetId: B }, ctx);
    dispatchIntent({ kind: "say", content: "今天生意如何？" }, ctx);

    const rows = eventRows();
    // Sanity: the brain actually produced events to check (not a vacuous pass).
    expect(rows.length).toBeGreaterThan(0);

    const emittedTypes = new Set(rows.map((r) => String(r.type)));
    // Every emitted type must be in the frozen union — no new client-facing type.
    for (const t of emittedTypes) {
      expect(SIM_EVENT_TYPES.has(t)).toBe(true);
    }
    // We expect at least these core routings to have fired.
    for (const expected of ["npc_goods_sold", "item_used", "quest_accepted", "quest_completed", "dialogue"]) {
      expect(emittedTypes.has(expected)).toBe(true);
    }
  });

  it("every emitted event row keeps the existing required columns (no new required field)", () => {
    db().prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run(A, 100);
    db()
      .prepare(`INSERT OR IGNORE INTO vendor_stock (npc_id, good_id, name, kind, unit_price, qty, occupation) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(B, "tea", "茶", "consumable", 5, 10, "茶摊");
    dispatchIntent({ kind: "buy", npcId: B, goodId: "tea", qty: 1 }, ctx);
    dispatchIntent({ kind: "start_conversation", targetId: B }, ctx);
    dispatchIntent({ kind: "say", content: "hi" }, ctx);

    const rows = eventRows();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      for (const col of REQUIRED_EVENT_COLUMNS) {
        expect(Object.prototype.hasOwnProperty.call(row, col)).toBe(true);
      }
      // data must remain JSON-parseable (clients parse it); tags too.
      expect(() => JSON.parse(String(row.data ?? "{}"))).not.toThrow();
    }
  });
});
