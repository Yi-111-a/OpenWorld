// server/src/agent-brain/memory/index.ts
//
// Public entrypoints for the free-agent brain memory subsystem (WX-BRAIN-REQ-003):
// importance scoring, embedding-gated vector retrieval with keyword degradation,
// and pure reflection. Consumed by SA-5 (conversation) and SA-8 (sim wiring).
//
// Ported design from a16z AI Town (MIT); Convex/PixiJS NOT ported.
// See docs/adr/ADR-0014-free-agent-brain.md. Spec: spec/014.

// Retrieval — the primary memory-lookup entrypoint (vector gate ON vs keyword OFF).
export {
  retrieveMemories,
  type RetrieveParams,
  type RetrievalResult,
  type RetrievalMode,
  type KeywordMemory,
} from "./retrieval.js";

// Importance scoring (0–9, NaN → default 5).
export { scoreImportance, type TextCompleter } from "./importance.js";

// Pure reflection (>500 accumulated importance gate → insights).
export {
  reflect,
  shouldReflect,
  type ReflectionStatement,
  type ReflectionInsight,
  type ReflectResult,
} from "./reflect.js";

// Pure scoring math + constants (for advanced callers / tests).
export {
  parseImportance,
  rankMemories,
  IMPORTANCE_DEFAULT,
  REFLECTION_IMPORTANCE_THRESHOLD,
  MEMORY_OVERFETCH,
  type RankableMemory,
  type RankedMemory,
} from "./scoring.js";

// Embedding provider (env-gated WX_EMBEDDINGS).
export {
  createEmbeddingProvider,
  isEmbeddingsEnabled,
  cosineSimilarity,
  type EmbeddingProvider,
  type Embedder,
} from "./embedding-provider.js";

// Verbatim AI Town prompts.
export { importancePrompt, reflectionPrompt } from "./prompts.js";
