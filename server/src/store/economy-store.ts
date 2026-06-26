// server/src/store/economy-store.ts
// 经济系统持久层（Phase 3 / WX-ECON-REQ-001/002/004）。
// 钱包 / 每角色物品库 / 商贩存量的权威读写，均为同步 better-sqlite3 调用；
// 购买的"原子事务"在 api/routes/economy.ts 用 db.transaction 串起本层的写操作。

import { getDb } from "./db.js";

export interface InventoryItemRow {
  id: string;
  ownerId: string;
  kind: string;
  name: string;
  qty: number;
}

export interface VendorGoodRow {
  goodId: string;
  name: string;
  kind: string;
  unitPrice: number;
  qty: number;
}

// ---- 钱包（character_wallets）----

/** 仅在缺省时播种起始金（已存在则不动 → 重启恢复不被覆盖）。 */
export function seedWallet(characterId: string, startGold: number): void {
  getDb()
    .prepare(`INSERT OR IGNORE INTO character_wallets (character_id, gold) VALUES (?, ?)`)
    .run(characterId, Math.max(0, Math.trunc(startGold)));
}

export function getGold(characterId: string): number {
  const row = getDb()
    .prepare(`SELECT gold FROM character_wallets WHERE character_id = ?`)
    .get(characterId) as { gold: number } | undefined;
  return row?.gold ?? 0;
}

export function setGold(characterId: string, gold: number): void {
  const value = Math.max(0, Math.trunc(gold));
  getDb()
    .prepare(
      `INSERT INTO character_wallets (character_id, gold) VALUES (?, ?)
       ON CONFLICT(character_id) DO UPDATE SET gold = excluded.gold, updated_at = datetime('now')`,
    )
    .run(characterId, value);
}

// ---- 物品库（inventory_items）----

export function getInventory(ownerId: string): InventoryItemRow[] {
  return (
    getDb()
      .prepare(`SELECT * FROM inventory_items WHERE owner_id = ? ORDER BY rowid`)
      .all(ownerId) as Array<{ id: string; owner_id: string; item_kind: string; name: string; qty: number }>
  ).map((r) => ({ id: r.id, ownerId: r.owner_id, kind: r.item_kind, name: r.name, qty: r.qty }));
}

/** 物品库内不同条目数（槽位占用）。同名物品合并为一条计 1 槽。 */
export function getInventorySlotCount(ownerId: string): number {
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS n FROM inventory_items WHERE owner_id = ?`)
    .get(ownerId) as { n: number };
  return row.n;
}

/** 加入物品：同 owner 同名同 kind 则累加数量，否则新建一条（占一个槽位）。 */
export function addInventoryItem(params: {
  id: string;
  ownerId: string;
  kind: string;
  name: string;
  qty: number;
  day?: number;
  tick?: number;
}): void {
  const db = getDb();
  const existing = db
    .prepare(`SELECT id, qty FROM inventory_items WHERE owner_id = ? AND name = ? AND item_kind = ? LIMIT 1`)
    .get(params.ownerId, params.name, params.kind) as { id: string; qty: number } | undefined;
  if (existing) {
    db.prepare(`UPDATE inventory_items SET qty = qty + ? WHERE id = ?`).run(params.qty, existing.id);
    return;
  }
  db.prepare(
    `INSERT INTO inventory_items (id, owner_id, item_kind, name, qty, acquired_day, acquired_tick)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(params.id, params.ownerId, params.kind, params.name, params.qty, params.day ?? null, params.tick ?? null);
}

/** 移除物品（按名+kind 扣数量；扣到 0 则删条）。返回是否成功。 */
export function removeInventoryItem(ownerId: string, name: string, kind: string, qty: number): boolean {
  const db = getDb();
  const existing = db
    .prepare(`SELECT id, qty FROM inventory_items WHERE owner_id = ? AND name = ? AND item_kind = ? LIMIT 1`)
    .get(ownerId, name, kind) as { id: string; qty: number } | undefined;
  if (!existing || existing.qty < qty) return false;
  if (existing.qty === qty) {
    db.prepare(`DELETE FROM inventory_items WHERE id = ?`).run(existing.id);
  } else {
    db.prepare(`UPDATE inventory_items SET qty = qty - ? WHERE id = ?`).run(qty, existing.id);
  }
  return true;
}

// ---- 商贩存量（vendor_stock）----

/** 仅在该 npc 尚无任何货时播种（已存在则不动 → 重启恢复运行期存量）。 */
export function seedVendor(npcId: string, occupation: string, goods: VendorGoodRow[]): void {
  const db = getDb();
  const has = db.prepare(`SELECT 1 FROM vendor_stock WHERE npc_id = ? LIMIT 1`).get(npcId);
  if (has) return;
  const insert = db.prepare(
    `INSERT OR IGNORE INTO vendor_stock (npc_id, good_id, name, kind, unit_price, qty, occupation)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const tx = db.transaction((rows: VendorGoodRow[]) => {
    for (const g of rows) insert.run(npcId, g.goodId, g.name, g.kind, g.unitPrice, g.qty, occupation);
  });
  tx(goods);
}

export function hasVendor(npcId: string): boolean {
  return Boolean(getDb().prepare(`SELECT 1 FROM vendor_stock WHERE npc_id = ? LIMIT 1`).get(npcId));
}

export function getVendorGoods(npcId: string): VendorGoodRow[] {
  return (
    getDb()
      .prepare(`SELECT good_id, name, kind, unit_price, qty FROM vendor_stock WHERE npc_id = ? ORDER BY rowid`)
      .all(npcId) as Array<{ good_id: string; name: string; kind: string; unit_price: number; qty: number }>
  ).map((r) => ({ goodId: r.good_id, name: r.name, kind: r.kind, unitPrice: r.unit_price, qty: r.qty }));
}

export function getVendorOccupation(npcId: string): string {
  const row = getDb()
    .prepare(`SELECT occupation FROM vendor_stock WHERE npc_id = ? LIMIT 1`)
    .get(npcId) as { occupation: string } | undefined;
  return row?.occupation ?? "";
}

export function setVendorGoodQty(npcId: string, goodId: string, qty: number): void {
  getDb()
    .prepare(`UPDATE vendor_stock SET qty = ? WHERE npc_id = ? AND good_id = ?`)
    .run(Math.max(0, Math.trunc(qty)), npcId, goodId);
}
