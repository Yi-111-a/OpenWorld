// server/src/services/economy-seed.ts
// 世界加载时播种经济初值（Phase 3 / WX-ECON-REQ-001/004）。
// 仅在表为空时播种（INSERT OR IGNORE / seedVendor 内部判空）→ 重启从世界 DB 恢复运行期状态，
// 不被起始值覆盖（WX-ECON-REQ-007）。

import fs from "node:fs";
import path from "node:path";
import type { CharacterProfile } from "../types/index.js";
import * as economyStore from "../store/economy-store.js";

export const DEFAULT_START_GOLD = 120;

interface VendorsFile {
  vendors?: Record<
    string,
    { occupation?: string; goods?: Array<{ goodId: string; name: string; kind: string; unitPrice: number; qty: number }> }
  >;
}

function readVendorsJson(worldDir: string): VendorsFile | null {
  const candidates = [path.join(worldDir, "config", "vendors.json"), path.join(worldDir, "vendors.json")];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        return JSON.parse(fs.readFileSync(p, "utf-8")) as VendorsFile;
      } catch {
        // 损坏的 vendors.json → 视为无商贩（不抛、不泄漏）。
        return null;
      }
    }
  }
  return null;
}

/**
 * 播种钱包 + 商贩存量。worldDir 为空（无世界）时只播钱包。
 * @param profiles 当前世界全部角色
 * @param worldDir 世界目录（含 config/vendors.json）
 */
export function seedEconomy(profiles: CharacterProfile[], worldDir: string | null | undefined): void {
  // 1) 钱包：每个角色一份起始金（profile.startGold 优先，否则默认）。缺省播种，不覆盖已有。
  for (const p of profiles) {
    const startGold =
      typeof (p as { startGold?: number }).startGold === "number"
        ? (p as { startGold?: number }).startGold!
        : DEFAULT_START_GOLD;
    economyStore.seedWallet(p.id, startGold);
  }

  // 2) 商贩存量：读 vendors.json，按 npcId 播种（仅当该 npc 尚无货）。
  if (!worldDir) return;
  const file = readVendorsJson(worldDir);
  if (!file?.vendors) return;
  for (const [npcId, v] of Object.entries(file.vendors)) {
    const goods = (v.goods ?? []).map((g) => ({
      goodId: String(g.goodId),
      name: String(g.name),
      kind: String(g.kind),
      unitPrice: Math.max(1, Math.trunc(g.unitPrice)),
      qty: Math.max(0, Math.trunc(g.qty)),
    }));
    if (goods.length > 0) economyStore.seedVendor(npcId, v.occupation ?? "", goods);
  }
}
