// test/diffusion-endpoint.test.ts
// WX-GOSSIP-REQ-005 / WX-GOSSIP-AC-005 — 扩散度量端点：GET /api/diffusion/:tag。

import { describe, it, expect } from "vitest";
import express from "express";
import request from "supertest";
import {
  deriveDiffusion,
  createDiffusionRouter,
  type DiffusionMemoryInput,
} from "../server/src/api/routes/diffusion.js";

function mem(
  partial: Partial<DiffusionMemoryInput> & { id: string; characterId: string },
): DiffusionMemoryInput & { id: string } {
  return {
    id: partial.id,
    characterId: partial.characterId,
    type: partial.type ?? "observation",
    gameDay: partial.gameDay ?? 1,
    gameTick: partial.gameTick ?? 0,
    viaCharacterId: partial.viaCharacterId,
    generation: partial.generation,
  };
}

describe("deriveDiffusion (WX-GOSSIP-AC-005)", () => {
  it("3 角色分别是亲历/gen1/gen2 → knownBy 长度 3，generation 与 via 正确", () => {
    const memories = [
      mem({ id: "m1", characterId: "npc_origin", type: "observation", gameDay: 1, gameTick: 0 }),
      mem({
        id: "m2",
        characterId: "npc_b",
        type: "hearsay",
        gameDay: 1,
        gameTick: 5,
        viaCharacterId: "npc_origin",
        generation: 1,
      }),
      mem({
        id: "m3",
        characterId: "npc_c",
        type: "hearsay",
        gameDay: 2,
        gameTick: 2,
        viaCharacterId: "npc_b",
        generation: 2,
      }),
    ];
    const result = deriveDiffusion("event:X", memories);
    expect(result.tag).toBe("event:X");
    expect(result.knownBy).toHaveLength(3);

    const origin = result.knownBy.find((k) => k.characterId === "npc_origin")!;
    expect(origin.generation).toBe(0);
    expect(origin.via).toBeNull();

    const b = result.knownBy.find((k) => k.characterId === "npc_b")!;
    expect(b.generation).toBe(1);
    expect(b.via).toBe("npc_origin");

    const c = result.knownBy.find((k) => k.characterId === "npc_c")!;
    expect(c.generation).toBe(2);
    expect(c.via).toBe("npc_b");
  });

  it("同一角色多条记忆（多次被转述）→ knownBy 只出现一次，取最早一条", () => {
    const memories = [
      mem({
        id: "m1",
        characterId: "npc_b",
        type: "hearsay",
        gameDay: 3,
        gameTick: 0,
        viaCharacterId: "npc_x",
        generation: 1,
      }),
      mem({
        id: "m2",
        characterId: "npc_b",
        type: "hearsay",
        gameDay: 1,
        gameTick: 0,
        viaCharacterId: "npc_origin",
        generation: 1,
      }),
    ];
    const result = deriveDiffusion("event:X", memories);
    expect(result.knownBy).toHaveLength(1);
    expect(result.knownBy[0].via).toBe("npc_origin"); // 更早的那条（day=1）
  });

  it("hearsay 但 generation 字段缺失（旧数据）→ 保守输出 1，不输出 undefined/null", () => {
    const memories = [mem({ id: "m1", characterId: "npc_b", type: "hearsay", gameDay: 1, gameTick: 0 })];
    const result = deriveDiffusion("event:X", memories);
    expect(result.knownBy[0].generation).toBe(1);
    expect(Number.isFinite(result.knownBy[0].generation)).toBe(true);
  });

  it("curve 单调不减，末尾值等于 knownBy.length", () => {
    const memories = [
      mem({ id: "m1", characterId: "a", gameDay: 1, gameTick: 0 }),
      mem({ id: "m2", characterId: "b", gameDay: 1, gameTick: 5 }),
      mem({ id: "m3", characterId: "c", gameDay: 3, gameTick: 0 }),
    ];
    const result = deriveDiffusion("event:X", memories);
    expect(result.curve.length).toBeGreaterThan(0);
    for (let i = 1; i < result.curve.length; i++) {
      expect(result.curve[i].knownCount).toBeGreaterThanOrEqual(result.curve[i - 1].knownCount);
    }
    expect(result.curve[result.curve.length - 1].knownCount).toBe(result.knownBy.length);
  });

  it("空输入（无人持有该 tag）→ knownBy:[] curve:[]", () => {
    const result = deriveDiffusion("event:nobody-knows", []);
    expect(result.knownBy).toEqual([]);
    expect(result.curve).toEqual([]);
  });

  it("是纯函数：同输入 → 逐字节同输出", () => {
    const memories = [mem({ id: "m1", characterId: "a", gameDay: 1, gameTick: 0 })];
    const r1 = deriveDiffusion("event:X", memories);
    const r2 = deriveDiffusion("event:X", memories);
    expect(r1).toEqual(r2);
  });
});

describe("GET /api/diffusion/:tag (WX-GOSSIP-AC-005)", () => {
  function buildApp(memoriesByTag: Record<string, (DiffusionMemoryInput & { id: string })[]>) {
    const app = express();
    app.use(
      "/api/diffusion",
      createDiffusionRouter({
        getMemoriesByTag: (tag: string) => memoriesByTag[tag] ?? [],
      }),
    );
    return app;
  }

  it("已知 tag → 200 + 正确 schema", async () => {
    const app = buildApp({
      "event:bar-night": [
        mem({ id: "m1", characterId: "npc_1", type: "observation", gameDay: 1, gameTick: 0 }),
        mem({
          id: "m2",
          characterId: "npc_2",
          type: "hearsay",
          gameDay: 1,
          gameTick: 10,
          viaCharacterId: "npc_1",
          generation: 1,
        }),
      ],
    });

    const res = await request(app).get("/api/diffusion/event:bar-night");
    expect(res.status).toBe(200);
    expect(res.body.tag).toBe("event:bar-night");
    expect(res.body.knownBy).toHaveLength(2);
    expect(Array.isArray(res.body.curve)).toBe(true);
  });

  it("未知 tag（无人持有）→ 200，knownBy:[] curve:[]（零扩散是合法状态，不是 404）", async () => {
    const app = buildApp({});
    const res = await request(app).get("/api/diffusion/event:nobody-knows");
    expect(res.status).toBe(200);
    expect(res.body.knownBy).toEqual([]);
    expect(res.body.curve).toEqual([]);
  });
});
