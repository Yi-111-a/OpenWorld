// server/src/agent-brain/memory/embedding-provider.ts
//
// Real-embedding provider for brain memory retrieval, gated by WX_EMBEDDINGS.
// Mirrors the existing image/LLM provider degradation writing (offline-provider.ts
// `isOfflineLLM`): env-gated, degradable, never leaks a key, never throws on a
// missing key — it simply reports "disabled" so the caller degrades to WorldX's
// EXISTING keyword+character+location retrieval.
//
// Red line (WX-BRAIN-REQ-003 / R4): embeddings must NEVER appear in the offline /
// deterministic snapshot / byte-assertion path. This provider is only consulted
// when the gate is ON; the degraded path produced by the caller carries NO vector
// fields. Ported design from a16z AI Town memory embedding retrieval (MIT); the
// Convex `ctx.vectorSearch` is replaced with a pluggable embedder + local cosine.
//
// Requirement: WX-BRAIN-REQ-003. Spec: spec/014. See docs/adr/ADR-0014.

/**
 * Whether the real embedding path is enabled: WX_EMBEDDINGS === "1" AND an API key
 * is present (SIMULATION_API_KEY, matching the LLM config source). Missing key →
 * disabled (degrade), never throws, never logs the key.
 *
 * WX_OFFLINE=1 forces disabled (offline determinism, mirrors isOfflineLLM).
 */
export function isEmbeddingsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.WX_OFFLINE === "1") return false;
  if (env.WX_EMBEDDINGS !== "1") return false;
  const key = env.SIMULATION_API_KEY ?? env.WX_EMBEDDINGS_API_KEY ?? "";
  return key.trim().length > 0;
}

/** A pluggable embedder — the real network call is injected so tests/CI never hit it. */
export type Embedder = (text: string) => Promise<number[]>;

/** Cosine similarity of two equal-length vectors; 0 if degenerate. */
export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Build an embedding provider. When enabled and given an `embedder`, exposes
 * `embed(text)`; when disabled (gate off / offline / no key), `enabled` is false
 * and the caller must degrade to keyword retrieval.
 *
 * The real DeepSeek/OpenAI embedding fetch is injected as `embedder` (env-gated,
 * so CI runs without a key never construct one). Never throws on a missing key.
 */
export interface EmbeddingProvider {
  readonly enabled: boolean;
  embed(text: string): Promise<number[] | null>;
}

export function createEmbeddingProvider(opts?: {
  env?: NodeJS.ProcessEnv;
  embedder?: Embedder;
}): EmbeddingProvider {
  const env = opts?.env ?? process.env;
  const enabled = isEmbeddingsEnabled(env) && typeof opts?.embedder === "function";
  const embedder = opts?.embedder;

  return {
    enabled,
    async embed(text: string): Promise<number[] | null> {
      if (!enabled || !embedder) return null;
      try {
        return await embedder(text);
      } catch {
        // Degrade silently (no key leak, no throw) — caller falls back to keyword path.
        return null;
      }
    },
  };
}
