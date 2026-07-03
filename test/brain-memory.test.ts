// test/brain-memory.test.ts
// WX-BRAIN-REQ-003 / WX-BRAIN-AC-003 — embedding memory + reflection.
//
// Behavior-level, OFFLINE-SAFE (no network, no key, no real embeddings in any
// byte-assertion path). Verifies:
//   - importance parse: NaN / non-numeric → default 5; digits parsed.
//   - retrieval gate ON (WX_EMBEDDINGS=1 + key + embedder) → vector path;
//     gate OFF / offline → WorldX existing keyword path, and the degraded result
//     contains NO vector/embedding fields (deterministic-snapshot safe).
//   - offline degradation determinism (two identical calls → deep equal).
//   - rankMemories pure math (recency 0.99^floor(hours), 3-signal equal-weight).
//   - reflect() pure gate (<=500 → no reflect; >500 → insights; out-of-range ids dropped).

import { describe, it, expect, beforeEach } from "vitest";
import type { MemoryEntry, GameTime } from "../server/src/types/index.js";
import type { MemoryManager } from "../server/src/core/memory-manager.js";
import {
  retrieveMemories,
  scoreImportance,
  reflect,
  shouldReflect,
  parseImportance,
  rankMemories,
  cosineSimilarity,
  isEmbeddingsEnabled,
  type RankableMemory,
} from "../server/src/agent-brain/memory/index.js";

// ── Fakes ────────────────────────────────────────────────────────────────────

const TIME: GameTime = { day: 1, tick: 100 };

function mem(overrides: Partial<MemoryEntry>): MemoryEntry {
  return {
    id: overrides.id ?? "m1",
    characterId: "alice",
    type: "conversation",
    content: "content",
    gameDay: 1,
    gameTick: 0,
    importance: 5,
    emotionalValence: 0,
    emotionalIntensity: 0,
    relatedCharacters: [],
    relatedLocation: "",
    relatedObjects: [],
    tags: [],
    decayFactor: 1,
    accessCount: 0,
    isLongTerm: false,
    ...overrides,
  };
}

/**
 * Minimal structural stand-in for MemoryManager exposing only the two methods
 * retrieval.ts calls. Records what keyword retrieval was asked for.
 */
function fakeManager(store: MemoryEntry[]): {
  mm: MemoryManager;
  keywordCalls: unknown[];
} {
  const keywordCalls: unknown[] = [];
  const mm = {
    retrieveMemories(params: {
      characterId: string;
      currentTime: GameTime;
      contextKeywords: string[];
      relatedCharacterIds?: string[];
      relatedLocation?: string;
      topK?: number;
    }): MemoryEntry[] {
      keywordCalls.push(params);
      // Simple deterministic "keyword" behaviour: return store filtered by
      // keyword substring match on content, sliced to topK, embeddings intact
      // (so we can assert retrieval.ts strips them).
      const kws = params.contextKeywords.map((k) => k.toLowerCase());
      const matched = store.filter((m) =>
        kws.length === 0 ? true : kws.some((k) => m.content.toLowerCase().includes(k)),
      );
      return matched.slice(0, params.topK ?? 10);
    },
    getRecentMemories(_characterId: string, limit: number): MemoryEntry[] {
      return store.slice(0, limit);
    },
  } as unknown as MemoryManager;
  return { mm, keywordCalls };
}

// ── importance ─────────────────────────────────────────────────────────────

describe("importance scoring (WX-BRAIN-AC-003)", () => {
  it("parseImportance: non-numeric / NaN → default 5", () => {
    expect(parseImportance("not a number")).toBe(5);
    expect(parseImportance("")).toBe(5);
    expect(parseImportance(null)).toBe(5);
    expect(parseImportance(undefined)).toBe(5);
    expect(parseImportance(NaN)).toBe(5);
  });

  it("parseImportance: extracts the first digit run", () => {
    expect(parseImportance("7")).toBe(7);
    expect(parseImportance("I'd say 3 out of 9")).toBe(3);
    expect(parseImportance("0")).toBe(0);
  });

  it("scoreImportance: no completer → deterministic default 5", async () => {
    expect(await scoreImportance("some memory")).toBe(5);
  });

  it("scoreImportance: completer text parsed; failure → default 5", async () => {
    expect(await scoreImportance("m", async () => "8")).toBe(8);
    expect(
      await scoreImportance("m", async () => {
        throw new Error("network down");
      }),
    ).toBe(5);
    expect(await scoreImportance("m", async () => "gibberish")).toBe(5);
  });
});

// ── rank math ────────────────────────────────────────────────────────────────

describe("rankMemories pure math (WX-BRAIN-AC-003)", () => {
  const HOUR = 60 * 60 * 1000;
  const now = 1_000 * HOUR;

  it("recency = 0.99^floor(hours); equal-weight 3-signal min-max; topK", () => {
    const candidates: RankableMemory[] = [
      // high relevance, high importance, fresh → best
      { id: "a", relevance: 0.9, importance: 9, lastAccessMs: now },
      // mid everything
      { id: "b", relevance: 0.5, importance: 5, lastAccessMs: now - 10 * HOUR },
      // low relevance, low importance, old → worst
      { id: "c", relevance: 0.1, importance: 1, lastAccessMs: now - 500 * HOUR },
    ];
    const ranked = rankMemories(candidates, now, 2);
    expect(ranked.map((r) => r.id)).toEqual(["a", "b"]);
    // "a" is max in all three normalized signals → overall == 3.
    expect(ranked[0].overallScore).toBeCloseTo(3, 6);
  });

  it("is a pure function — identical inputs → identical output", () => {
    const candidates: RankableMemory[] = [
      { id: "a", relevance: 0.3, importance: 4, lastAccessMs: now - 2 * HOUR },
      { id: "b", relevance: 0.7, importance: 2, lastAccessMs: now - 30 * HOUR },
    ];
    expect(rankMemories(candidates, now, 5)).toEqual(rankMemories(candidates, now, 5));
  });

  it("empty candidate set → empty", () => {
    expect(rankMemories([], now, 3)).toEqual([]);
  });
});

// ── retrieval gate ───────────────────────────────────────────────────────────

describe("retrieval gate ON vs OFF (WX-BRAIN-AC-003)", () => {
  const store = [
    mem({ id: "m1", content: "met the blacksmith at the market", embedding: [1, 0, 0] }),
    mem({ id: "m2", content: "bought bread from vendor", embedding: [0, 1, 0] }),
    mem({ id: "m3", content: "a quiet walk by the river", embedding: [0, 0, 1] }),
  ];

  const OFFLINE_ENV = { WX_OFFLINE: "1" } as unknown as NodeJS.ProcessEnv;
  const GATE_ON_ENV = {
    WX_EMBEDDINGS: "1",
    SIMULATION_API_KEY: "test-key-not-real",
  } as unknown as NodeJS.ProcessEnv;

  it("isEmbeddingsEnabled: gate off by default, on with WX_EMBEDDINGS=1 + key", () => {
    expect(isEmbeddingsEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isEmbeddingsEnabled({ WX_EMBEDDINGS: "1" } as NodeJS.ProcessEnv)).toBe(false); // no key
    expect(isEmbeddingsEnabled(GATE_ON_ENV)).toBe(true);
    expect(
      isEmbeddingsEnabled({ ...GATE_ON_ENV, WX_OFFLINE: "1" } as NodeJS.ProcessEnv),
    ).toBe(false); // offline forces off
  });

  it("gate OFF (offline) → keyword path, NO vector fields present", async () => {
    const { mm, keywordCalls } = fakeManager(store);
    const res = await retrieveMemories({
      memoryManager: mm,
      characterId: "alice",
      currentTime: TIME,
      queryText: "who did I meet",
      contextKeywords: ["market"],
      env: OFFLINE_ENV,
      topK: 3,
    });

    expect(res.mode).toBe("keyword");
    expect(keywordCalls.length).toBe(1); // degraded to existing memoryManager.retrieveMemories
    expect(res.memories.length).toBeGreaterThan(0);
    // Red line R4: no embedding / vector field on any returned memory.
    for (const m of res.memories) {
      expect("embedding" in m).toBe(false);
      expect((m as Record<string, unknown>)._relevance).toBeUndefined();
      expect(JSON.stringify(m)).not.toContain("embedding");
    }
  });

  it("gate OFF degradation is deterministic (two calls deep-equal)", async () => {
    const { mm: mm1 } = fakeManager(store);
    const { mm: mm2 } = fakeManager(store);
    const a = await retrieveMemories({
      memoryManager: mm1,
      characterId: "alice",
      currentTime: TIME,
      queryText: "q",
      contextKeywords: ["vendor"],
      env: OFFLINE_ENV,
      topK: 3,
    });
    const b = await retrieveMemories({
      memoryManager: mm2,
      characterId: "alice",
      currentTime: TIME,
      queryText: "q",
      contextKeywords: ["vendor"],
      env: OFFLINE_ENV,
      topK: 3,
    });
    expect(a).toEqual(b);
  });

  it("gate ON (+ injected embedder) → vector path, not keyword", async () => {
    const { mm, keywordCalls } = fakeManager(store);
    // Query embedding closest to m1 ([1,0,0]).
    const embedder = async (_text: string) => [1, 0, 0];
    const res = await retrieveMemories({
      memoryManager: mm,
      characterId: "alice",
      currentTime: TIME,
      queryText: "market blacksmith",
      contextKeywords: ["market"],
      env: GATE_ON_ENV,
      embedder,
      nowMs: 0,
      topK: 2,
    });

    expect(res.mode).toBe("vector");
    expect(keywordCalls.length).toBe(0); // did NOT fall back to keyword path
    // m1 (embedding [1,0,0]) is the closest → ranked first.
    expect(res.memories[0].id).toBe("m1");
    // Even the vector path returns vector-free entries (no raw embedding leaked).
    for (const m of res.memories) {
      expect("embedding" in m).toBe(false);
    }
  });

  it("gate ON but embedder fails → degrades to keyword (never throws)", async () => {
    const { mm, keywordCalls } = fakeManager(store);
    const res = await retrieveMemories({
      memoryManager: mm,
      characterId: "alice",
      currentTime: TIME,
      queryText: "q",
      contextKeywords: ["river"],
      env: GATE_ON_ENV,
      embedder: async () => {
        throw new Error("embedding api down");
      },
      topK: 3,
    });
    expect(res.mode).toBe("keyword");
    expect(keywordCalls.length).toBe(1);
    for (const m of res.memories) expect("embedding" in m).toBe(false);
  });

  it("cosineSimilarity basic sanity", () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 6);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 6);
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
  });
});

// ── reflection ───────────────────────────────────────────────────────────────

describe("reflect() pure function (WX-BRAIN-AC-003)", () => {
  function statements(count: number, importanceEach: number) {
    return Array.from({ length: count }, (_, i) => ({
      description: `Statement ${i}`,
      importance: importanceEach,
    }));
  }

  it("<=threshold (150, WX-PLAN-REQ-008) accumulated importance → no reflection", () => {
    // 16 statements * 9 = 144 <= 150
    const s = statements(16, 9);
    expect(shouldReflect(s)).toBe(false);
    const r = reflect(s, JSON.stringify([{ insight: "x", statementIds: [0] }]));
    expect(r.reflected).toBe(false);
    expect(r.insights).toEqual([]);
  });

  it(">threshold (150) accumulated importance → reflects and returns insights", () => {
    const s = statements(60, 9); // 540 > 150
    expect(shouldReflect(s)).toBe(true);
    const raw = JSON.stringify([
      { insight: "Alice values the market", statementIds: [0, 1] },
      { insight: "Alice enjoys quiet walks", statementIds: [2] },
    ]);
    const r = reflect(s, raw);
    expect(r.reflected).toBe(true);
    expect(r.insights.length).toBe(2);
    expect(r.insights[0]).toEqual({
      insight: "Alice values the market",
      statementIds: [0, 1],
    });
  });

  it("out-of-range statementIds are dropped; insight with no valid id discarded", () => {
    const s = statements(60, 9); // >500
    const raw = JSON.stringify([
      { insight: "valid-partial", statementIds: [0, 999, -1] }, // keep 0
      { insight: "all-invalid", statementIds: [999, 1000] }, // dropped entirely
      { insight: "", statementIds: [0] }, // empty insight dropped
    ]);
    const r = reflect(s, raw);
    expect(r.reflected).toBe(true);
    expect(r.insights).toEqual([{ insight: "valid-partial", statementIds: [0] }]);
  });

  it("malformed LLM output → reflected:true with empty insights (never throws)", () => {
    const s = statements(60, 9);
    expect(reflect(s, "this is not json").insights).toEqual([]);
    expect(reflect(s, "this is not json").reflected).toBe(true);
    expect(reflect(s, {}).insights).toEqual([]);
  });

  it("is pure — identical inputs → identical output", () => {
    const s = statements(60, 9);
    const raw = JSON.stringify([{ insight: "a", statementIds: [0] }]);
    expect(reflect(s, raw)).toEqual(reflect(s, raw));
  });
});
