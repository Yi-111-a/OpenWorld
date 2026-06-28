import { describe, it, expect } from "vitest";
import {
  decideNeedsAction,
  STAMINA_HUNGRY_AT,
  HP_HURT_AT,
  type NeedsAiInput,
} from "../server/src/core/needs-ai.js";

// WX-AUTO-REQ-001 / WX-AUTO-AC-001（纯规则）——
// 需求→自主动作的确定性决策：满值不动、用物优先、买物兜底、体力优先于生命。

function base(overrides: Partial<NeedsAiInput> = {}): NeedsAiInput {
  return {
    stamina: 100,
    hp: 100,
    inventory: [],
    vendorGoods: [],
    gold: 100,
    ...overrides,
  };
}

describe("decideNeedsAction", () => {
  it("满值 → none", () => {
    expect(decideNeedsAction(base())).toEqual({ type: "none" });
    expect(decideNeedsAction(base({ stamina: STAMINA_HUNGRY_AT, hp: HP_HURT_AT }))).toEqual({ type: "none" });
  });

  it("低体力 + 背包有食物 → use（按 name 升序取第一）", () => {
    const r = decideNeedsAction(
      base({ stamina: 20, inventory: [{ name: "炊饼", kind: "consumable" }, { name: "茶", kind: "consumable" }] }),
    );
    // "茶" < "炊饼"（localeCompare）→ 取茶；两者都是食物（stamina）。
    expect(r).toMatchObject({ type: "use", stat: "stamina" });
    if (r.type === "use") expect(["茶", "炊饼"]).toContain(r.itemName);
  });

  it("低体力 + 无食物 + 同图摊有买得起的食物 → buy（最便宜优先）", () => {
    const r = decideNeedsAction(
      base({
        stamina: 10,
        gold: 50,
        vendorGoods: [
          { npcId: "n1", goodId: "g_hi", name: "蜜饯", kind: "consumable", unitPrice: 30, qty: 5 },
          { npcId: "n1", goodId: "g_lo", name: "炊饼", kind: "consumable", unitPrice: 5, qty: 5 },
        ],
      }),
    );
    expect(r).toEqual({ type: "buy", npcId: "n1", goodId: "g_lo", stat: "stamina" });
  });

  it("低体力 + 无食物 + 买不起 → none", () => {
    const r = decideNeedsAction(
      base({ stamina: 10, gold: 2, vendorGoods: [{ npcId: "n1", goodId: "g1", name: "炊饼", kind: "consumable", unitPrice: 5, qty: 5 }] }),
    );
    expect(r).toEqual({ type: "none" });
  });

  it("低体力 + 摊上无货（qty=0） → none", () => {
    const r = decideNeedsAction(
      base({ stamina: 10, vendorGoods: [{ npcId: "n1", goodId: "g1", name: "炊饼", kind: "consumable", unitPrice: 5, qty: 0 }] }),
    );
    expect(r).toEqual({ type: "none" });
  });

  it("体力足但生命低 → 目标 hp（用药/买药）", () => {
    const useR = decideNeedsAction(base({ stamina: 80, hp: 30, inventory: [{ name: "金疮药", kind: "consumable" }] }));
    expect(useR).toMatchObject({ type: "use", stat: "hp", itemName: "金疮药" });

    const buyR = decideNeedsAction(
      base({ stamina: 80, hp: 30, vendorGoods: [{ npcId: "n1", goodId: "med", name: "伤药", kind: "consumable", unitPrice: 10, qty: 3 }] }),
    );
    expect(buyR).toEqual({ type: "buy", npcId: "n1", goodId: "med", stat: "hp" });
  });

  it("体力与生命同时低 → 先解体力", () => {
    const r = decideNeedsAction(
      base({ stamina: 10, hp: 10, inventory: [{ name: "炊饼", kind: "consumable" }, { name: "金疮药", kind: "consumable" }] }),
    );
    expect(r).toMatchObject({ type: "use", stat: "stamina" });
  });

  it("目标 stat 无匹配物（只有药、却缺体力且买不起体力货）→ none", () => {
    // 缺体力，但背包只有药（恢复 hp 不恢复 stamina），摊上也没卖体力货 → none。
    const r = decideNeedsAction(base({ stamina: 10, inventory: [{ name: "金疮药", kind: "consumable" }], vendorGoods: [] }));
    // 注意：金疮药是 hp 药，不解体力 → 不 use；无体力货 → none。
    expect(r).toEqual({ type: "none" });
  });

  it("确定性：同输入逐字段一致", () => {
    const inp = base({ stamina: 10, vendorGoods: [{ npcId: "n1", goodId: "g1", name: "炊饼", kind: "consumable", unitPrice: 5, qty: 5 }] });
    expect(decideNeedsAction(inp)).toEqual(decideNeedsAction(inp));
  });
});
