// generators/map/src/bake-with-review.mjs
// WX-GEN-REQ-003 — 出图 → 视觉审查 → 不过则追加意见重出（≤maxAttempts）→ 上限仍不过则降级接受。
// 纯编排 + 依赖注入：genImage / reviewImage 由调用方提供（真实路径=Seedream / Gemini；测试=替身）。
// 永不抛审查相关异常；审查降级（degraded）视为通过。

/**
 * @param {object} opts
 * @param {string} opts.basePrompt        基础提示词（art 指令套模板后的完整提示词）
 * @param {(prompt:string, attempt:number)=>Promise<Buffer>} opts.genImage   出图替身 / Seedream
 * @param {(buffer:Buffer, attempt:number)=>Promise<{pass:boolean,issues?:string[],promptAdjustments?:string,degraded?:boolean}>} opts.reviewImage  审查替身 / Gemini
 * @param {number} [opts.maxAttempts=3]   最多出图次数
 * @returns {Promise<{ buffer:Buffer, attempts:number, accepted:boolean, prompts:string[], reviews:object[] }>}
 */
export async function bakeWithReview({ basePrompt, genImage, reviewImage, maxAttempts = 3 }) {
  if (typeof genImage !== "function") throw new Error("bakeWithReview: genImage 必须为函数");
  if (typeof reviewImage !== "function") throw new Error("bakeWithReview: reviewImage 必须为函数");
  const max = Math.max(1, Math.floor(maxAttempts));

  let prompt = String(basePrompt || "");
  const prompts = [];
  const reviews = [];
  let lastBuffer = null;

  for (let attempt = 1; attempt <= max; attempt++) {
    prompts.push(prompt);
    lastBuffer = await genImage(prompt, attempt);

    let verdict;
    try {
      verdict = await reviewImage(lastBuffer, attempt);
    } catch {
      // 审查替身 / Gemini 抛错 → 该轮降级为通过（不泄漏错误细节）。
      verdict = { pass: true, issues: [], promptAdjustments: "", degraded: true };
    }
    verdict = verdict && typeof verdict === "object" ? verdict : { pass: true, degraded: true };
    reviews.push(verdict);

    if (verdict.pass || verdict.degraded) {
      return { buffer: lastBuffer, attempts: attempt, accepted: true, prompts, reviews };
    }

    // 不过：把审查给的 promptAdjustments 追加进提示词后重出（若还有配额）。
    const adj = typeof verdict.promptAdjustments === "string" ? verdict.promptAdjustments.trim() : "";
    if (adj) {
      prompt = `${prompt}\n\n[审查补充约束] ${adj}`;
    } else if (Array.isArray(verdict.issues) && verdict.issues.length) {
      prompt = `${prompt}\n\n[审查发现问题，请修正] ${verdict.issues.join("；")}`;
    }
  }

  // 到达上限仍未通过 → 降级接受最后一版。
  return { buffer: lastBuffer, attempts: max, accepted: false, prompts, reviews };
}
