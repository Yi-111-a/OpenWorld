import { describe, it, expect } from "vitest";
import { deriveQuestsFromMemories } from "../server/src/core/quests.js";
import type { MemoryEntry } from "../server/src/types/character.js";

// WX-QUEST-REQ-001 / WX-QUEST-TEST-001 — 记忆驱动确定性任务生成。

function mem(over: Partial<MemoryEntry>): MemoryEntry {
  return {
    id: "m1",
    characterId: "npc_a",
    type: "reflection",
    content: "",
    gameDay: 1,
    gameTick: 0,
    importance: 8,
    emotionalValence: 0,
    emotionalIntensity: 1,
    relatedCharacters: [],
    relatedLocation: "main_area",
    relatedObjects: [],
    tags: [],
    decayFactor: 1,
    accessCount: 0,
    isLongTerm: false,
    ...over,
  };
}

const npc = { id: "npc_a", name: "王掌柜" };

describe("deriveQuestsFromMemories：模板分类", () => {
  it("fetch：含'找回'+relatedObjects → fetch 任务，itemName 正确", () => {
    const out = deriveQuestsFromMemories(npc, [mem({ id: "m_f", content: "昨夜店里少了一件玉佩，想找回。", relatedObjects: ["玉佩"], importance: 8 })]);
    expect(out).toHaveLength(1);
    expect(out[0].type).toBe("fetch");
    expect(out[0].itemName).toBe("玉佩");
    expect(out[0].giverId).toBe("npc_a");
    expect(out[0].memorySourceId).toBe("m_f");
  });

  it("deliver：含'送给'+物品+目标角色 → deliver 任务，targetId 正确", () => {
    const out = deriveQuestsFromMemories(npc, [mem({ id: "m_d", content: "替我把信送给李半仙。", relatedObjects: ["信"], relatedCharacters: ["npc_li"], importance: 9 })]);
    expect(out).toHaveLength(1);
    expect(out[0].type).toBe("deliver");
    expect(out[0].itemName).toBe("信");
    expect(out[0].targetId).toBe("npc_li");
  });

  it("talk：含'打听'+目标角色 → talk 任务", () => {
    const out = deriveQuestsFromMemories(npc, [mem({ id: "m_t", content: "去打听一下失物的消息。", relatedCharacters: ["npc_li"], importance: 7 })]);
    expect(out).toHaveLength(1);
    expect(out[0].type).toBe("talk");
    expect(out[0].targetId).toBe("npc_li");
    expect(out[0].itemName).toBeUndefined();
  });
});

describe("deriveQuestsFromMemories：阈值 / 缺字段 / 空集", () => {
  it("importance < 7 → 不产生任务", () => {
    expect(deriveQuestsFromMemories(npc, [mem({ id: "m", content: "想找回玉佩。", relatedObjects: ["玉佩"], importance: 6 })])).toHaveLength(0);
  });

  it("无 quest 信号 → 空", () => {
    expect(deriveQuestsFromMemories(npc, [mem({ id: "m", content: "今天草甸天气不错。", importance: 9 })])).toHaveLength(0);
  });

  it("deliver/talk 缺目标角色 → 跳过；fetch 缺物品 → 跳过", () => {
    expect(deriveQuestsFromMemories(npc, [mem({ id: "m", content: "替我把信送给某人。", relatedObjects: ["信"], importance: 8 })])).toHaveLength(0); // 无 relatedCharacters
    expect(deriveQuestsFromMemories(npc, [mem({ id: "m", content: "想采买点东西。", importance: 8 })])).toHaveLength(0); // 无 relatedObjects
  });

  it("目标角色为自己 → 跳过", () => {
    expect(deriveQuestsFromMemories(npc, [mem({ id: "m", content: "去打听消息。", relatedCharacters: ["npc_a"], importance: 8 })])).toHaveLength(0);
  });
});

describe("deriveQuestsFromMemories：确定性 + 奖励有界", () => {
  it("同输入两次逐字段一致、id 稳定", () => {
    const ms = [
      mem({ id: "m_f", content: "想找回玉佩。", relatedObjects: ["玉佩"], importance: 8 }),
      mem({ id: "m_t", content: "去打听消息。", relatedCharacters: ["npc_li"], importance: 7 }),
    ];
    const a = deriveQuestsFromMemories(npc, ms);
    const b = deriveQuestsFromMemories(npc, ms);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a).toHaveLength(2);
    // id 由 giver|memory|type 派生，稳定。
    expect(a[0].id).toMatch(/^quest_[0-9a-f]{8}$/);
    expect(new Set(a.map((q) => q.id)).size).toBe(2);
  });

  it("rewardGold > 0 且 ≤ 上限 40", () => {
    for (const imp of [7, 8, 9, 10]) {
      const out = deriveQuestsFromMemories(npc, [mem({ id: "m", content: "想找回玉佩。", relatedObjects: ["玉佩"], importance: imp })]);
      expect(out[0].rewardGold).toBeGreaterThan(0);
      expect(out[0].rewardGold).toBeLessThanOrEqual(40);
    }
  });
});
