import { describe, it, expect } from "vitest";
import {
  settleNeeds,
  resolveItemEffect,
  applyEffect,
  staminaDecayPerTick,
  STAMINA_DECAY_PER_DAY,
} from "../server/src/core/needs.js";
import { gateSprintByStamina, createSprintState } from "../client/src/systems/player-movement.js";

// WX-NEED-REQ-001/002/003 / WX-NEED-TEST-001 —— 需求纯规则：体力衰减（每天 −20%）、物品效果、钳制、体力 gate。

describe("staminaDecayPerTick + settleNeeds：约每游戏日 −20%", () => {
  it("每天 −20% 配置；一天的 tick 全走完 → 体力 −20、生命不变", () => {
    expect(STAMINA_DECAY_PER_DAY).toBe(20);
    const ticksPerDay = 28;
    const rate = staminaDecayPerTick(ticksPerDay); // 20/28
    const r = settleNeeds({ hp: 100, stamina: 100, updatedTick: 0 }, ticksPerDay, rate);
    expect(r.stamina).toBe(80);
    expect(r.hp).toBe(100);
  });
  it("不同世界（一天 96 tick）走半天 → 约 −10%", () => {
    const rate = staminaDecayPerTick(96);
    expect(settleNeeds({ hp: 100, stamina: 100, updatedTick: 0 }, 48, rate).stamina).toBe(90);
  });
  it("体力下限 0（不为负）", () => {
    expect(settleNeeds({ hp: 80, stamina: 4, updatedTick: 0 }, 1000, staminaDecayPerTick(28)).stamina).toBe(0);
  });
  it("时间逆行（elapsed<0）不增体力", () => {
    expect(settleNeeds({ hp: 80, stamina: 50, updatedTick: 10 }, 3, staminaDecayPerTick(28)).stamina).toBe(50);
  });
});

describe("resolveItemEffect：物品 → 效果（确定性）", () => {
  it("食物 → +体力", () => {
    expect(resolveItemEffect("炊饼", "consumable")).toEqual({ stat: "stamina", amount: 20 });
    expect(resolveItemEffect("羊肉汤", "consumable")).toEqual({ stat: "stamina", amount: 20 });
  });
  it("酒 → +体力（少）", () => {
    expect(resolveItemEffect("米酒", "consumable")).toEqual({ stat: "stamina", amount: 10 });
  });
  it("药 → +生命", () => {
    expect(resolveItemEffect("草药", "consumable")).toEqual({ stat: "hp", amount: 25 });
    expect(resolveItemEffect("膏药", "consumable")).toEqual({ stat: "hp", amount: 25 });
    expect(resolveItemEffect("安神汤剂", "consumable")).toEqual({ stat: "hp", amount: 25 });
  });
  it("其它 consumable 兜底 +体力 15", () => {
    expect(resolveItemEffect("南海香料", "consumable")).toEqual({ stat: "stamina", amount: 15 });
  });
  it("工具/珍玩不可用 → null", () => {
    expect(resolveItemEffect("青瓷碗", "tool")).toBeNull();
    expect(resolveItemEffect("铜镜", "treasure")).toBeNull();
  });
});

describe("applyEffect：钳到 0–100", () => {
  it("加生命越界钳到 100", () => {
    expect(applyEffect({ hp: 90, stamina: 80 }, { stat: "hp", amount: 25 })).toEqual({ hp: 100, stamina: 80 });
  });
  it("加体力越界钳到 100", () => {
    expect(applyEffect({ hp: 50, stamina: 95 }, { stat: "stamina", amount: 20 })).toEqual({ hp: 50, stamina: 100 });
  });
});

describe("gateSprintByStamina：体力软惩罚", () => {
  it("体力=0 → 强制退出加速跑", () => {
    const sprinting = { ...createSprintState(), sprinting: true };
    expect(gateSprintByStamina(sprinting, 0).sprinting).toBe(false);
  });
  it("体力>0 → 原样返回（同引用）", () => {
    const s = { ...createSprintState(), sprinting: true };
    expect(gateSprintByStamina(s, 5)).toBe(s);
  });
});
