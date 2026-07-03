// test/gossip-provenance.test.ts
// WX-GOSSIP-REQ-002 / WX-GOSSIP-AC-002 — 溯源代际计算（computeGeneration 纯函数）。

import { describe, it, expect } from "vitest";
import type { MemoryEntry } from "../server/src/types/character.js";
import { computeGeneration } from "../server/src/agent-brain/memory/gossip.js";

function mem(partial: Partial<MemoryEntry> & { id: string; content: string }): MemoryEntry {
  return {
    id: partial.id,
    characterId: partial.characterId ?? "npc_x",
    type: partial.type ?? "observation",
    content: partial.content,
    gameDay: partial.gameDay ?? 1,
    gameTick: partial.gameTick ?? 0,
    importance: partial.importance ?? 5,
    emotionalValence: partial.emotionalValence ?? 0,
    emotionalIntensity: partial.emotionalIntensity ?? 2,
    relatedCharacters: partial.relatedCharacters ?? [],
    relatedLocation: partial.relatedLocation ?? "",
    relatedObjects: partial.relatedObjects ?? [],
    tags: partial.tags ?? [],
    decayFactor: partial.decayFactor ?? 1,
    accessCount: partial.accessCount ?? 0,
    isLongTerm: partial.isLongTerm ?? false,
    sourceCharacterId: partial.sourceCharacterId,
    viaCharacterId: partial.viaCharacterId,
    generation: partial.generation,
  };
}

describe("computeGeneration (WX-GOSSIP-AC-002)", () => {
  it("via 是亲历者（existingViaMemory undefined）→ generation=1, source=via=viaId", () => {
    const result = computeGeneration(undefined, "npc_a");
    expect(result).toEqual({
      sourceCharacterId: "npc_a",
      viaCharacterId: "npc_a",
      generation: 1,
    });
  });

  it("via 是亲历者（existingViaMemory 非 hearsay 类型）→ 同上", () => {
    const nonHearsay = mem({ id: "m1", content: "亲眼所见", type: "observation" });
    const result = computeGeneration(nonHearsay, "npc_a");
    expect(result).toEqual({
      sourceCharacterId: "npc_a",
      viaCharacterId: "npc_a",
      generation: 1,
    });
  });

  it("via 自己持有 generation=1 的 hearsay → 新记录 generation=2，source 沿用原源头", () => {
    const priorHearsay = mem({
      id: "m2",
      content: "听说的事",
      type: "hearsay",
      sourceCharacterId: "npc_origin",
      viaCharacterId: "npc_a",
      generation: 1,
    });
    const result = computeGeneration(priorHearsay, "npc_a");
    expect(result).toEqual({
      sourceCharacterId: "npc_origin",
      viaCharacterId: "npc_a",
      generation: 2,
    });
  });

  it("再传（generation=2 的 hearsay 再转述）→ generation=3，source 不变", () => {
    const priorHearsay = mem({
      id: "m3",
      content: "听说的事",
      type: "hearsay",
      sourceCharacterId: "npc_origin",
      viaCharacterId: "npc_b",
      generation: 2,
    });
    const result = computeGeneration(priorHearsay, "npc_c");
    expect(result).toEqual({
      sourceCharacterId: "npc_origin",
      viaCharacterId: "npc_c",
      generation: 3,
    });
  });

  it("旧数据（generation 字段缺失的 hearsay）→ 保守视为 1，结果 generation=2，不产生 NaN/undefined", () => {
    const legacyHearsay = mem({
      id: "m4",
      content: "旧版本写入的听说",
      type: "hearsay",
      // sourceCharacterId / viaCharacterId / generation 均未设置（模拟旧数据）
    });
    const result = computeGeneration(legacyHearsay, "npc_d");
    expect(result.generation).toBe(2);
    expect(Number.isFinite(result.generation)).toBe(true);
    expect(result.sourceCharacterId).toBe("npc_d"); // 旧数据无 sourceCharacterId，兜底为 viaId
    expect(result.viaCharacterId).toBe("npc_d");
  });

  it("旧数据但 sourceCharacterId 存在、generation 缺失 → source 沿用，generation 保守为 2", () => {
    const legacyHearsayWithSource = mem({
      id: "m5",
      content: "半旧数据",
      type: "hearsay",
      sourceCharacterId: "npc_origin",
    });
    const result = computeGeneration(legacyHearsayWithSource, "npc_e");
    expect(result).toEqual({
      sourceCharacterId: "npc_origin",
      viaCharacterId: "npc_e",
      generation: 2,
    });
  });
});
