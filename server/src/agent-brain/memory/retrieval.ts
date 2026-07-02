// server/src/agent-brain/memory/retrieval.ts
//
// Brain memory retrieval entrypoint (WX-BRAIN-REQ-003). This is the single
// function SA-5 (conversation) / SA-8 (sim wiring) call to get relevant memories
// for an agent.
//
//   - Gate ON  (WX_EMBEDDINGS=1 + key, provider.enabled): vector path — embed the
//     query, overfetch 10× from the character's memories, cosine-score, then rank
//     with AI Town's pure math (relevance+recency+importance, equal-weight).
//   - Gate OFF / offline / no key: degrade to WorldX's EXISTING keyword+character+
//     location retrieval (`memoryManager.retrieveMemories`). The degraded result
//     is the plain existing MemoryEntry[]; this module STRIPS any `embedding`
//     field so the degraded path carries NO vector data and is safe for
//     deterministic snapshots / byte assertions (WX-BRAIN-REQ-003 / R4).
//
// Ported design from a16z AI Town `searchMemories` / `rankAndTouchMemories` (MIT);
// Convex `ctx.vectorSearch` replaced by an injected embedder + local cosine.
// Does NOT modify core/memory-manager.ts logic — it only CALLS its public API.
//
// Spec: spec/014. See docs/adr/ADR-0014-free-agent-brain.md.

import type { MemoryEntry, GameTime } from "../../types/index.js";
import type { MemoryManager } from "../../core/memory-manager.js";
import { MEMORY_OVERFETCH, rankMemories, type RankableMemory } from "./scoring.js";
import {
  createEmbeddingProvider,
  cosineSimilarity,
  type Embedder,
} from "./embedding-provider.js";

/**
 * A memory as returned by the DEGRADED (keyword) path. It is exactly WorldX's
 * MemoryEntry minus any `embedding` — deliberately vector-free so it can appear
 * in deterministic snapshots. `Omit<MemoryEntry, "embedding">` guarantees at the
 * type level that no vector field is present.
 */
export type KeywordMemory = Omit<MemoryEntry, "embedding">;

/** Which retrieval path produced the result. */
export type RetrievalMode = "vector" | "keyword";

export interface RetrievalResult {
  mode: RetrievalMode;
  /**
   * Retrieved memories, highest relevance first. Vector-path entries may carry an
   * `_relevance` score; keyword-path entries are plain vector-free MemoryEntries.
   */
  memories: KeywordMemory[];
}

export interface RetrieveParams {
  memoryManager: MemoryManager;
  characterId: string;
  currentTime: GameTime;
  /** Natural-language query used for the embedding (vector path). */
  queryText: string;
  /** Keyword tokens used for the degraded path (and character/location scoping). */
  contextKeywords: string[];
  relatedCharacterIds?: string[];
  relatedLocation?: string;
  topK?: number;
  /** Absolute real-time (ms) for recency in ranking. Injected → deterministic. */
  nowMs?: number;
  /** Optional real embedder (only used when the gate is on). Never called in CI. */
  embedder?: Embedder;
  /** Optional env override (tests). */
  env?: NodeJS.ProcessEnv;
  /**
   * Optional read-only source of a memory's embedding for the vector path. When
   * omitted, only memories whose own `embedding` field is populated are scored.
   */
  getEmbedding?: (memory: MemoryEntry) => number[] | undefined;
}

/** Strip the embedding field so the degraded/returned entry carries no vector data. */
function stripEmbedding(m: MemoryEntry): KeywordMemory {
  // Destructure the vector field out; the rest is byte-safe.
  const { embedding: _embedding, ...rest } = m;
  return rest;
}

/**
 * Retrieve relevant memories for an agent, choosing vector vs keyword path by the
 * WX_EMBEDDINGS gate. NEVER throws: any vector-path failure degrades to keyword.
 */
export async function retrieveMemories(
  params: RetrieveParams,
): Promise<RetrievalResult> {
  const topK = params.topK ?? 3;
  const provider = createEmbeddingProvider({
    env: params.env,
    embedder: params.embedder,
  });

  if (provider.enabled) {
    try {
      const vector = await retrieveViaVector(params, provider.embed.bind(provider), topK);
      if (vector) return vector;
    } catch {
      // fall through to keyword degradation
    }
  }

  return retrieveViaKeyword(params, topK);
}

/**
 * DEGRADED path — WorldX's existing keyword+character+location retrieval.
 * Wraps `memoryManager.retrieveMemories` (unchanged logic) and strips embeddings.
 * Result contains NO vector fields → safe for deterministic snapshots.
 */
function retrieveViaKeyword(
  params: RetrieveParams,
  topK: number,
): RetrievalResult {
  const entries = params.memoryManager.retrieveMemories({
    characterId: params.characterId,
    currentTime: params.currentTime,
    contextKeywords: params.contextKeywords,
    relatedCharacterIds: params.relatedCharacterIds,
    relatedLocation: params.relatedLocation,
    topK,
  });

  return {
    mode: "keyword",
    memories: entries.map(stripEmbedding),
  };
}

/**
 * VECTOR path — embed the query, overfetch the character's memories 10×, cosine
 * score against each memory's embedding, then rank with AI Town's pure math.
 * Returns null (→ caller degrades) if no query embedding is available.
 */
async function retrieveViaVector(
  params: RetrieveParams,
  embed: (text: string) => Promise<number[] | null>,
  topK: number,
): Promise<RetrievalResult | null> {
  const queryEmbedding = await embed(params.queryText);
  if (!queryEmbedding || queryEmbedding.length === 0) return null;

  const nowMs = params.nowMs ?? Date.now();

  // Overfetch 10× candidates from the character's recent memories.
  const overfetch = Math.max(topK * MEMORY_OVERFETCH, topK);
  const candidateEntries = params.memoryManager.getRecentMemories(
    params.characterId,
    overfetch,
  );

  const rankable: RankableMemory[] = [];
  const byId = new Map<string, MemoryEntry>();
  for (const m of candidateEntries) {
    const emb = params.getEmbedding ? params.getEmbedding(m) : m.embedding;
    if (!emb || emb.length === 0) continue;
    byId.set(m.id, m);
    rankable.push({
      id: m.id,
      relevance: cosineSimilarity(queryEmbedding, emb),
      importance: m.importance,
      lastAccessMs: nowMs, // brain lacks per-memory real-time lastAccess; recency uniform here
    });
  }

  if (rankable.length === 0) return null;

  const ranked = rankMemories(rankable, nowMs, topK);
  const memories: KeywordMemory[] = [];
  for (const r of ranked) {
    const m = byId.get(r.id);
    if (m) {
      // Vector path still returns vector-free entries to callers; the relevance is
      // attached as a non-vector numeric annotation for downstream ordering only.
      const out = stripEmbedding(m) as KeywordMemory & { _relevance?: number };
      out._relevance = r.overallScore;
      memories.push(out);
    }
  }

  return { mode: "vector", memories };
}
