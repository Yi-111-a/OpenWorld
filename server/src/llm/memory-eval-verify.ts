// server/src/llm/memory-eval-verify.ts
// WX-BRAIN-REQ-013 — memory_eval 批量调用的 ID 回填校验（记忆隔离第二道墙，方案 §3）。
//
// 批量评估多个 NPC 的记忆时，模型可能张冠李戴：把评估写到不属于输入的 memoryId 上。
// 这里提供纯函数校验 + 编排：结果的 memoryId 必须都属于输入 ID 集合、无越界、无重复关键错配；
// 校验失败 → 该批作废重跑 1 次；再失败 → 返回空评估（降级默认分，不改动任何记忆）。
//
// 纯函数、无副作用、可字节复现；不 import server 运行时（DB/引擎），便于 harness 单测。

export interface MemoryEvalItem {
  memoryId: string;
  importance?: number;
  emotionalValence?: number;
  emotionalIntensity?: number;
  tags?: string[];
}

export interface MemoryEvalVerifyResult {
  ok: boolean;
  /** 校验失败原因（人类可读；ok=true 时为空串）。 */
  reason: string;
}

/**
 * 校验一批评估结果是否忠实回填到输入记忆 ID 上。
 * 规则（全部满足才 ok）：
 *  1. 每个评估的 memoryId 都必须属于 inputIds（不得张冠李戴 / 编造 ID）。
 *  2. 无重复 memoryId（同一条被评两次视为错配）。
 *  3. 评估条数不得超过输入条数（越界）。
 */
export function verifyMemoryEvalBatch(
  inputIds: readonly string[],
  evaluations: readonly MemoryEvalItem[],
): MemoryEvalVerifyResult {
  const inputSet = new Set(inputIds);
  const seen = new Set<string>();

  if (evaluations.length > inputIds.length) {
    return {
      ok: false,
      reason: `evaluations count ${evaluations.length} exceeds input count ${inputIds.length}`,
    };
  }

  for (const evaluation of evaluations) {
    const id = evaluation.memoryId;
    if (typeof id !== "string" || id.length === 0) {
      return { ok: false, reason: "evaluation has empty/invalid memoryId" };
    }
    if (!inputSet.has(id)) {
      return { ok: false, reason: `evaluation references unknown memoryId "${id}"` };
    }
    if (seen.has(id)) {
      return { ok: false, reason: `duplicate evaluation for memoryId "${id}"` };
    }
    seen.add(id);
  }

  return { ok: true, reason: "" };
}

/**
 * 编排：跑一批 memory_eval，校验回填；失败重跑 1 次；仍失败 → 空评估（降级默认分）。
 * `evalFn(ids)` 注入实际的 LLM 批量评估（返回 evaluations 数组）；本函数只管校验/重试/降级，永不抛。
 *
 * 返回被采纳的 evaluations（只含通过校验的批；降级时为 []），并附上一次运行的诊断。
 */
export async function runMemoryEvalWithVerification(
  pendingIds: readonly string[],
  evalFn: (ids: readonly string[]) => Promise<MemoryEvalItem[]>,
  maxRetries: number = 1,
): Promise<{ evaluations: MemoryEvalItem[]; attempts: number; degraded: boolean; lastReason: string }> {
  if (pendingIds.length === 0) {
    return { evaluations: [], attempts: 0, degraded: false, lastReason: "" };
  }

  let lastReason = "";
  const totalAttempts = maxRetries + 1;
  for (let attempt = 1; attempt <= totalAttempts; attempt++) {
    let evaluations: MemoryEvalItem[];
    try {
      evaluations = await evalFn(pendingIds);
    } catch (err) {
      lastReason = `evalFn threw: ${err instanceof Error ? err.message : String(err)}`;
      continue; // 重试
    }

    const verdict = verifyMemoryEvalBatch(pendingIds, evaluations ?? []);
    if (verdict.ok) {
      return { evaluations: evaluations ?? [], attempts: attempt, degraded: false, lastReason: "" };
    }
    lastReason = verdict.reason;
    // 作废该批，进入下一次尝试。
  }

  // 全部尝试失败 → 降级默认分（空评估，调用方不改动任何记忆）。
  return { evaluations: [], attempts: totalAttempts, degraded: true, lastReason };
}
