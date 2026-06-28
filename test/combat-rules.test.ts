import { describe, it, expect } from "vitest";
import { resolveAttack, type ResolveAttackParams, DEFAULT_ATTACK_POWER } from "../server/src/core/combat.js";

// WX-COMBAT-REQ-001 / WX-COMBAT-AC-001（纯规则）——
// 伤害结算的确定性、边界与"失败零变化"。纯函数、无 IO、无 LLM、无随机。

function base(overrides: Partial<ResolveAttackParams> = {}): ResolveAttackParams {
  return {
    attacker: { id: "a", mapId: "m1", location: "main_area", pos: { x: 100, y: 100 }, hp: 100 },
    target: { id: "t", mapId: "m1", location: "main_area", pos: { x: 110, y: 100 }, hp: 100 },
    interactRadiusPx: 96,
    ...overrides,
  };
}

describe("resolveAttack", () => {
  it("合法攻击：固定伤害与 hp 结算", () => {
    const r = resolveAttack(base());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.damage).toBe(DEFAULT_ATTACK_POWER); // 20 - 0
    expect(r.targetHpBefore).toBe(100);
    expect(r.targetHpAfter).toBe(80);
    expect(r.defeated).toBe(false);
  });

  it("防御降低伤害，但至少掉 1", () => {
    expect(resolveAttack(base({ target: { id: "t", mapId: "m1", location: "main_area", hp: 100, defense: 5 } }))).toMatchObject({ ok: true, damage: 15 });
    // 防御 ≥ 攻击 → 仍至少 1。
    expect(resolveAttack(base({ target: { id: "t", mapId: "m1", location: "main_area", hp: 100, defense: 999 } }))).toMatchObject({ ok: true, damage: 1 });
  });

  it("自定义攻击力", () => {
    const r = resolveAttack(base({ attacker: { id: "a", mapId: "m1", location: "main_area", hp: 100, attackPower: 35 } }));
    expect(r).toMatchObject({ ok: true, damage: 35, targetHpAfter: 65 });
  });

  it("打到 0 → defeated（hp 钳于 0，不为负）", () => {
    const r = resolveAttack(base({ target: { id: "t", mapId: "m1", location: "main_area", hp: 12 }, attacker: { id: "a", mapId: "m1", location: "main_area", hp: 100, attackPower: 50 } }));
    expect(r).toMatchObject({ ok: true, targetHpAfter: 0, defeated: true });
  });

  it("自打 → self_target", () => {
    expect(resolveAttack(base({ target: { id: "a", mapId: "m1", location: "main_area", hp: 100 } }))).toMatchObject({ ok: false, code: "self_target" });
  });

  it("攻击者已倒下 → attacker_defeated", () => {
    expect(resolveAttack(base({ attacker: { id: "a", mapId: "m1", location: "main_area", hp: 0 } }))).toMatchObject({ ok: false, code: "attacker_defeated" });
  });

  it("目标已被击败 → target_defeated", () => {
    expect(resolveAttack(base({ target: { id: "t", mapId: "m1", location: "main_area", hp: 0 } }))).toMatchObject({ ok: false, code: "target_defeated" });
  });

  it("不同图 → cross_map", () => {
    expect(resolveAttack(base({ target: { id: "t", mapId: "m2", location: "main_area", hp: 100, pos: { x: 110, y: 100 } } }))).toMatchObject({ ok: false, code: "cross_map" });
  });

  it("超出半径 → out_of_range（双方都有坐标）", () => {
    expect(resolveAttack(base({ target: { id: "t", mapId: "m1", location: "main_area", hp: 100, pos: { x: 1000, y: 1000 } } }))).toMatchObject({ ok: false, code: "out_of_range" });
  });

  it("缺坐标 → 退化为同图即可（不判距离）", () => {
    const r = resolveAttack(base({
      attacker: { id: "a", mapId: "m1", location: "main_area", hp: 100 },
      target: { id: "t", mapId: "m1", location: "main_area", hp: 100 },
    }));
    expect(r.ok).toBe(true);
  });

  it("确定性：同输入逐字段一致", () => {
    expect(resolveAttack(base())).toEqual(resolveAttack(base()));
  });
});
