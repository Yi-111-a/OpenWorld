// test/brain-bridge.test.ts — WX-BRAIN-REQ-004 / WX-BRAIN-AC-004 (SA-7).
//
// The intent→command bridge must translate each AgentIntent into WorldX's
// EXISTING service call → existing validation → single transaction → existing
// domain event, and treat every illegal/unroutable intent as a strict no-op
// (no state change, no event, no throw). Behavior-level, offline-safe.
//
// LEGAL matrix   — each kind emits the CORRECT existing event and mutates state
//                  identically to the manual command (incl. reputation-adjusted
//                  buy price → proves reuse of resolveBuy, not a parallel rule).
// ILLEGAL matrix — unknown npc/good, cross-map, insufficient stock/gold, unknown
//                  quest, controlled actor, parse failure → zero delta / zero
//                  event / no throw.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { bootstrapOfflineWorld, type OfflineWorld, REPO_ROOT } from "./helpers/world-harness.js";
// NOTE: server modules (bridge + intent-schema) MUST be imported dynamically
// AFTER bootstrapOfflineWorld() has chdir'd into server/, otherwise the
// config-loader binds CONFIGS_DIR to the wrong cwd (see MEMORY: harness tests
// must not static-import server modules).
type AgentIntent = import("../server/src/agent-brain/intent-schema.js").AgentIntent;
type BridgeContext = import("../server/src/agent-brain/bridge/index.js").BridgeContext;

let dispatchIntent: typeof import("../server/src/agent-brain/bridge/index.js").dispatchIntent;
let parseAgentIntent: typeof import("../server/src/agent-brain/intent-schema.js").parseAgentIntent;

async function loadBridge(w: OfflineWorld) {
  const serverUrl = (rel: string) =>
    pathToFileURL(path.join(REPO_ROOT, "server", "src", rel)).href;
  ({ dispatchIntent } = await import(serverUrl("agent-brain/bridge/index.ts")));
  ({ parseAgentIntent } = await import(serverUrl("agent-brain/intent-schema.ts")));

  // quest-service.ts reads the GLOBAL appContext (characterManager/worldManager)
  // for its same-map + time + giver-memory lookups. The offline harness builds
  // its own managers over the shared :memory: DB but does not init appContext,
  // so point appContext at the harness's managers (same DB) — this is exactly
  // the wiring SA-8's real stepAiBrain relies on in the initialized runtime.
  const appCtx = (await import(serverUrl("services/app-context.ts"))).appContext;
  appCtx.worldManager = w.worldManager;
  appCtx.characterManager = w.characterManager;
}

const A = "xiaoli"; // acting agent
const B = "laozhang"; // vendor / quest giver / conversation partner
const MAP = "town"; // give both a shared non-null mapId so same-map rules pass

let world: OfflineWorld;
let ctx: BridgeContext;

function db() {
  return world.modules.db.getDb();
}

function eventRows(): Array<{ type: string; actor_id: string | null; target_id: string | null; tags: string; data: string }> {
  return db()
    .prepare(`SELECT type, actor_id, target_id, tags, data FROM events ORDER BY rowid`)
    .all() as Array<{ type: string; actor_id: string | null; target_id: string | null; tags: string; data: string }>;
}
function eventCount(): number {
  return (db().prepare(`SELECT COUNT(*) AS n FROM events`).get() as { n: number }).n;
}
function gold(id: string): number {
  const r = db().prepare(`SELECT gold FROM character_wallets WHERE character_id=?`).get(id) as { gold: number } | undefined;
  return r?.gold ?? 0;
}
function inventory(id: string): Array<{ name: string; kind: string; qty: number }> {
  return db().prepare(`SELECT name, item_kind AS kind, qty FROM inventory_items WHERE owner_id=? ORDER BY rowid`).all(id) as any[];
}
function vendorQty(npc: string, goodId: string): number | null {
  const r = db().prepare(`SELECT qty FROM vendor_stock WHERE npc_id=? AND good_id=?`).get(npc, goodId) as { qty: number } | undefined;
  return r?.qty ?? null;
}
function stamina(id: string): number | null {
  const r = db().prepare(`SELECT stamina FROM character_needs WHERE character_id=?`).get(id) as { stamina: number } | undefined;
  return r?.stamina ?? null;
}
function questStatus(questId: string, receiver: string): string | null {
  const r = db().prepare(`SELECT status FROM quest_progress WHERE quest_id=? AND receiver_id=?`).get(questId, receiver) as { status: string } | undefined;
  return r?.status ?? null;
}
function pos(id: string): { x: number | null; y: number | null } {
  const r = db().prepare(`SELECT x, y FROM character_states WHERE character_id=?`).get(id) as { x: number | null; y: number | null };
  return r;
}
function setMap(id: string, mapId: string | null): void {
  db().prepare(`UPDATE character_states SET map_id=? WHERE character_id=?`).run(mapId, id);
}
function setPos(id: string, x: number, y: number): void {
  db().prepare(`UPDATE character_states SET x=?, y=? WHERE character_id=?`).run(x, y, id);
}

/** A snapshot of everything the illegal matrix must leave unchanged. */
function snapshot() {
  return {
    events: eventCount(),
    goldA: gold(A),
    goldB: gold(B),
    invA: JSON.stringify(inventory(A)),
    invB: JSON.stringify(inventory(B)),
    stamA: stamina(A),
    posA: JSON.stringify(pos(A)),
  };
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
  // Put both on the same non-null map so same-map service checks resolve true.
  setMap(A, MAP);
  setMap(B, MAP);
});

afterEach(() => {
  world.teardown();
});

// ===========================================================================
// LEGAL MATRIX — each kind → correct existing event via the existing service.
// ===========================================================================
describe("LEGAL matrix — routes through existing services + emits existing events", () => {
  it("buy → npc_goods_sold (resolveBuy tx: gold moves, vendor decrements, item added, reputation applied)", () => {
    db().prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run(A, 100);
    db().prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run(B, 0);
    db()
      .prepare(`INSERT OR IGNORE INTO vendor_stock (npc_id, good_id, name, kind, unit_price, qty, occupation) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(B, "tea", "茶", "consumable", 5, 10, "茶摊");

    const r = dispatchIntent({ kind: "buy", npcId: B, goodId: "tea", qty: 2 }, ctx);

    expect(r.ok).toBe(true);
    if (r.ok) expect(r.eventType).toBe("npc_goods_sold");
    expect(gold(A)).toBe(90); // 100 - 5*2
    expect(gold(B)).toBe(10); // seller received 10
    expect(vendorQty(B, "tea")).toBe(8);
    expect(inventory(A).find((i) => i.name === "茶")?.qty).toBe(2);
    const ev = eventRows().find((e) => e.type === "npc_goods_sold");
    expect(ev?.actor_id).toBe(A);
    expect(ev?.target_id).toBe(B);
    // reputation_changed appended in same path (seller warms to buyer) — proves reuse.
    expect(eventRows().some((e) => e.type === "reputation_changed")).toBe(true);
  });

  it("buy — reputation-adjusted price still applies (proves resolveBuy reuse, not a parallel rule)", () => {
    db().prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run(A, 1000);
    db().prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run(B, 0);
    db()
      .prepare(`INSERT OR IGNORE INTO vendor_stock (npc_id, good_id, name, kind, unit_price, qty, occupation) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(B, "cake", "糕", "consumable", 100, 10, "点心摊");
    // Seller B holds high reputation toward buyer A → discounted unit price.
    db()
      .prepare(`INSERT OR REPLACE INTO reputation (holder_id, toward_id, score) VALUES (?, ?, ?)`)
      .run(B, A, 100);

    const goldBefore = gold(A);
    const r = dispatchIntent({ kind: "buy", npcId: B, goodId: "cake", qty: 1 }, ctx);
    expect(r.ok).toBe(true);
    const paid = goldBefore - gold(A);
    // adjustUnitPrice(100, +100 rep) is strictly less than base 100 → discount applied.
    expect(paid).toBeGreaterThan(0);
    expect(paid).toBeLessThan(100);
    const ev = eventRows().find((e) => e.type === "npc_goods_sold");
    const data = JSON.parse(ev!.data);
    expect(data.unitPrice).toBe(paid); // event carries the reputation-adjusted price
    expect(data.unitPrice).toBeLessThan(100);
  });

  it("use_item → item_used (resolveItemEffect + applyEffect tx: item removed, stamina restored)", () => {
    // Give A a consumable and a low stamina to observe recovery.
    db()
      .prepare(`INSERT OR IGNORE INTO inventory_items (id, owner_id, item_kind, name, qty) VALUES (?, ?, ?, ?, ?)`)
      .run("inv1", A, "consumable", "炊饼", 2);
    db().prepare(`INSERT OR REPLACE INTO character_needs (character_id, hp, stamina, updated_tick) VALUES (?, ?, ?, ?)`).run(A, 100, 40, 0);

    const r = dispatchIntent({ kind: "use_item", itemName: "炊饼", itemKind: "consumable" }, ctx);

    expect(r.ok).toBe(true);
    if (r.ok) expect(r.eventType).toBe("item_used");
    expect(inventory(A).find((i) => i.name === "炊饼")?.qty).toBe(1); // one consumed
    expect(stamina(A)!).toBeGreaterThan(40); // food restored stamina
    expect(eventRows().some((e) => e.type === "item_used" && e.actor_id === A)).toBe(true);
  });

  it("accept_quest → quest_accepted (acceptQuest service; progress → accepted)", () => {
    seedQuest("q1", B, "fetch", "灯笼");
    const r = dispatchIntent({ kind: "accept_quest", questId: "q1" }, ctx);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.eventType).toBe("quest_accepted");
    expect(questStatus("q1", A)).toBe("accepted");
    expect(eventRows().some((e) => e.type === "quest_accepted" && e.actor_id === A)).toBe(true);
  });

  it("complete_quest → quest_completed (completeQuest service; reward paid, item consumed)", () => {
    seedQuest("q2", B, "fetch", "灯笼");
    // Accept first (through the bridge, same service), then satisfy the fetch condition.
    dispatchIntent({ kind: "accept_quest", questId: "q2" }, ctx);
    db()
      .prepare(`INSERT OR IGNORE INTO inventory_items (id, owner_id, item_kind, name, qty) VALUES (?, ?, ?, ?, ?)`)
      .run("inv_lantern", A, "misc", "灯笼", 1);
    db().prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run(A, 0);

    const r = dispatchIntent({ kind: "complete_quest", questId: "q2" }, ctx);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.eventType).toBe("quest_completed");
    expect(questStatus("q2", A)).toBe("completed");
    expect(gold(A)).toBeGreaterThan(0); // reward paid
    expect(inventory(A).some((i) => i.name === "灯笼")).toBe(false); // fetch item consumed
    expect(eventRows().some((e) => e.type === "quest_completed" && e.actor_id === A)).toBe(true);
  });

  it("start_conversation → active session persisted (both participants marked in_conversation)", () => {
    const r = dispatchIntent({ kind: "start_conversation", targetId: B }, ctx);
    expect(r.ok).toBe(true);
    const session = world.worldManager.listDialogueSessions().find((s) => s.participants.includes(A));
    expect(session).toBeTruthy();
    expect(session!.participants).toContain(B);
    expect(world.characterManager.getState(A).currentAction).toBe("in_conversation");
    expect(world.characterManager.getState(B).currentAction).toBe("in_conversation");
  });

  it("start_conversation clears planActivityLabel for both participants (WX-ACT-REQ-002, spec/028)", () => {
    // Pre-seed a non-null plan-activity label on both parties (as plan-follow would have
    // written it) to prove start_conversation actively clears it, not merely leaves null alone.
    world.characterManager.updateState(A, { planActivityLabel: "卖酒中" });
    world.characterManager.updateState(B, { planActivityLabel: "忙着干活" });

    const r = dispatchIntent({ kind: "start_conversation", targetId: B }, ctx);
    expect(r.ok).toBe(true);
    expect(world.characterManager.getState(A).planActivityLabel).toBeNull();
    expect(world.characterManager.getState(B).planActivityLabel).toBeNull();
  });

  it("say → dialogue event within the active session", () => {
    dispatchIntent({ kind: "start_conversation", targetId: B }, ctx);
    const r = dispatchIntent({ kind: "say", content: "今天生意怎么样？" }, ctx);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.eventType).toBe("dialogue");
    const ev = eventRows().find((e) => e.type === "dialogue");
    expect(ev?.actor_id).toBe(A);
    expect(ev?.target_id).toBe(B);
    const data = JSON.parse(ev!.data);
    expect(data.turns[0].content).toBe("今天生意怎么样？");
  });

  it("leave_conversation → session ends + double-sided conversation memory written", () => {
    dispatchIntent({ kind: "start_conversation", targetId: B }, ctx);
    dispatchIntent({ kind: "say", content: "喝口茶吧。" }, ctx);
    const r = dispatchIntent({ kind: "leave_conversation" }, ctx);
    expect(r.ok).toBe(true);
    // Session removed.
    expect(world.worldManager.listDialogueSessions().some((s) => s.participants.includes(A))).toBe(false);
    // Both sides got a conversation memory referencing the other.
    const memA = world.characterManager.memoryManager.getRecentMemories(A, 10);
    const memB = world.characterManager.memoryManager.getRecentMemories(B, 10);
    expect(memA.some((m: any) => m.type === "conversation" && (m.relatedCharacters ?? []).includes(B))).toBe(true);
    expect(memB.some((m: any) => m.type === "conversation" && (m.relatedCharacters ?? []).includes(A))).toBe(true);
  });

  it("move_to {x,y} → authoritative pixel position updated (no event, like /api/move-self)", () => {
    const before = eventCount();
    // (0,0) is walkable in the baseline grid; (32,32) would be blocked.
    const r = dispatchIntent({ kind: "move_to", target: { x: 0, y: 0 } }, ctx);
    expect(r.ok).toBe(true);
    expect(pos(A)).toEqual({ x: 0, y: 0 });
    expect(eventCount()).toBe(before); // movement emits no domain event
  });

  it("move_to {characterId} → resolves target's position then walks there", () => {
    setPos(B, 0, 0); // B at a walkable pixel
    const r = dispatchIntent({ kind: "move_to", target: { characterId: B } }, ctx);
    expect(r.ok).toBe(true);
    expect(pos(A)).toEqual({ x: 0, y: 0 });
  });

  it("idle → ok no-op (no event, no throw)", () => {
    const before = eventCount();
    const r = dispatchIntent({ kind: "idle", reason: "歇一会儿" }, ctx);
    expect(r.ok).toBe(true);
    expect(eventCount()).toBe(before);
  });

  it("every emitted brain event type is a member of the existing SimEventType union (no new types)", () => {
    // Exercise the state-changing intents and confirm no unexpected event type.
    db().prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run(A, 100);
    db()
      .prepare(`INSERT OR IGNORE INTO vendor_stock (npc_id, good_id, name, kind, unit_price, qty, occupation) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(B, "tea", "茶", "consumable", 5, 10, "茶摊");
    dispatchIntent({ kind: "buy", npcId: B, goodId: "tea", qty: 1 }, ctx);
    dispatchIntent({ kind: "start_conversation", targetId: B }, ctx);
    dispatchIntent({ kind: "say", content: "hi" }, ctx);

    const allowed = new Set([
      "action_start", "action_end", "movement", "dialogue", "relationship_change",
      "memory_formed", "emotion_shift", "world_state_change", "event_triggered",
      "diary_entry", "daily_plan", "reflection", "npc_goods_sold", "npc_goods_bought",
      "item_used", "quest_accepted", "quest_completed", "reputation_changed", "combat_attack",
    ]);
    for (const e of eventRows()) expect(allowed.has(e.type)).toBe(true);
  });
});

// ===========================================================================
// ILLEGAL MATRIX — no state change, no event, no throw.
// ===========================================================================
describe("ILLEGAL matrix — strict no-op (zero delta / zero event / no throw)", () => {
  it("buy from unknown npc → no-op", () => {
    db().prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run(A, 100);
    const snap = snapshot();
    const r = dispatchIntent({ kind: "buy", npcId: "ghost_npc", goodId: "tea", qty: 1 }, ctx);
    expect(r.ok).toBe(false);
    expect(snapshot()).toEqual(snap);
  });

  it("buy unknown good from a real vendor → no-op", () => {
    db().prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run(A, 100);
    db()
      .prepare(`INSERT OR IGNORE INTO vendor_stock (npc_id, good_id, name, kind, unit_price, qty, occupation) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(B, "tea", "茶", "consumable", 5, 10, "茶摊");
    const snap = snapshot();
    const r = dispatchIntent({ kind: "buy", npcId: B, goodId: "no_such_good", qty: 1 }, ctx);
    expect(r.ok).toBe(false);
    expect(snapshot()).toEqual(snap);
  });

  it("buy with insufficient gold → no-op (no partial write)", () => {
    db().prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run(A, 1);
    db()
      .prepare(`INSERT OR IGNORE INTO vendor_stock (npc_id, good_id, name, kind, unit_price, qty, occupation) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(B, "tea", "茶", "consumable", 5, 10, "茶摊");
    const snap = snapshot();
    const r = dispatchIntent({ kind: "buy", npcId: B, goodId: "tea", qty: 1 }, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("insufficient_gold");
    expect(snapshot()).toEqual(snap);
  });

  it("buy across maps → no-op (cross_map from resolveBuy)", () => {
    db().prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run(A, 100);
    db()
      .prepare(`INSERT OR IGNORE INTO vendor_stock (npc_id, good_id, name, kind, unit_price, qty, occupation) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(B, "tea", "茶", "consumable", 5, 10, "茶摊");
    setMap(B, "other_town"); // seller on a different map
    const snap = snapshot();
    const r = dispatchIntent({ kind: "buy", npcId: B, goodId: "tea", qty: 1 }, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("cross_map");
    expect(snapshot()).toEqual(snap);
  });

  it("use_item not in inventory → no-op", () => {
    db().prepare(`INSERT OR REPLACE INTO character_needs (character_id, hp, stamina, updated_tick) VALUES (?, ?, ?, ?)`).run(A, 100, 40, 0);
    const snap = snapshot();
    const r = dispatchIntent({ kind: "use_item", itemName: "不存在的药" }, ctx);
    expect(r.ok).toBe(false);
    expect(snapshot()).toEqual(snap);
  });

  it("use_item that is not usable (tool) → no-op", () => {
    db()
      .prepare(`INSERT OR IGNORE INTO inventory_items (id, owner_id, item_kind, name, qty) VALUES (?, ?, ?, ?, ?)`)
      .run("inv_tool", A, "tool", "锤子", 1);
    db().prepare(`INSERT OR REPLACE INTO character_needs (character_id, hp, stamina, updated_tick) VALUES (?, ?, ?, ?)`).run(A, 100, 40, 0);
    const snap = snapshot();
    const r = dispatchIntent({ kind: "use_item", itemName: "锤子", itemKind: "tool" }, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("not_usable");
    expect(snapshot()).toEqual(snap);
  });

  it("accept unknown quest → no-op", () => {
    const snap = snapshot();
    const r = dispatchIntent({ kind: "accept_quest", questId: "no_quest" }, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("not_found");
    expect(snapshot()).toEqual(snap);
  });

  it("complete a quest that was never accepted → no-op", () => {
    seedQuest("q_open", B, "fetch", "灯笼");
    const snap = snapshot();
    const r = dispatchIntent({ kind: "complete_quest", questId: "q_open" }, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("not_accepted");
    expect(snapshot()).toEqual(snap);
    // Progress stays 'offered' (seeded) — the failed complete did NOT advance it.
    expect(questStatus("q_open", A)).toBe("offered");
  });

  it("say with no active conversation → no-op", () => {
    const snap = snapshot();
    const r = dispatchIntent({ kind: "say", content: "对着空气说话" }, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("no_active_conversation");
    expect(snapshot()).toEqual(snap);
  });

  it("move_to a blocked / out-of-bounds pixel → no-op (position unchanged)", () => {
    setPos(A, 0, 0);
    const snap = snapshot();
    // grid[4][4] != 0 → pixel (32,32) blocked.
    const rBlocked = dispatchIntent({ kind: "move_to", target: { x: 32, y: 32 } }, ctx);
    expect(rBlocked.ok).toBe(false);
    // way out of bounds.
    const rOob = dispatchIntent({ kind: "move_to", target: { x: 100000, y: 100000 } }, ctx);
    expect(rOob.ok).toBe(false);
    expect(snapshot()).toEqual(snap);
    expect(pos(A)).toEqual({ x: 0, y: 0 });
  });

  it("controlled actor emitting ANY intent → no-op (WX-SEC / WX-MOVE-REQ-003)", () => {
    // Set A up so a buy WOULD otherwise succeed, then take control of A.
    db().prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run(A, 100);
    db()
      .prepare(`INSERT OR IGNORE INTO vendor_stock (npc_id, good_id, name, kind, unit_price, qty, occupation) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(B, "tea", "茶", "consumable", 5, 10, "茶摊");
    world.modules.controlManager.controlCharacter(world.characterManager, A);
    const snap = snapshot();

    for (const intent of [
      { kind: "buy", npcId: B, goodId: "tea", qty: 1 },
      { kind: "move_to", target: { x: 0, y: 0 } },
      { kind: "start_conversation", targetId: B },
      { kind: "idle", reason: "x" },
    ] as AgentIntent[]) {
      const r = dispatchIntent(intent, ctx);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe("actor_controlled");
    }
    expect(snapshot()).toEqual(snap);
  });

  it("malformed brain output (parse failure) is a no-op — parseAgentIntent returns null, nothing dispatched", () => {
    const snap = snapshot();
    const parsed = parseAgentIntent({ kind: "buy", npcId: "", goodId: "tea" }); // empty npcId fails schema
    expect(parsed).toBeNull();
    // The caller (stepAiBrain) would skip a null intent; assert no state moved.
    expect(snapshot()).toEqual(snap);
  });

  it("start_conversation with self / controlled target → no-op", () => {
    const snapSelf = snapshot();
    expect(dispatchIntent({ kind: "start_conversation", targetId: A }, ctx).ok).toBe(false);
    expect(snapshot()).toEqual(snapSelf);

    world.modules.controlManager.controlCharacter(world.characterManager, B);
    // A is not controlled; B is. A tries to start conversation with controlled B.
    const r = dispatchIntent({ kind: "start_conversation", targetId: B }, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("target_controlled");
  });
});

// --- helpers ---------------------------------------------------------------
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
