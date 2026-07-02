// server/src/agent-brain/memory/prompts.ts
//
// Importance-scoring + reflection prompts, ported VERBATIM from a16z AI Town
// (https://github.com/a16z-infra/ai-town, MIT License), file `convex/agent/memory.ts`.
// Only the *design* (prompt text / scoring math / reflection gate) is ported; the
// Convex engine / PixiJS front-end are NOT. See docs/adr/ADR-0014-free-agent-brain.md.
//
// Requirement: WX-BRAIN-REQ-003 (embedding memory + reflection). Spec: spec/014.
//
// ─────────────────────────────────────────────────────────────────────────────
// a16z AI Town — MIT License
// Copyright (c) 2023 a16z
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction ... (full MIT text: see upstream LICENSE).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Importance-scoring prompt (a16z AI Town `calculateImportance`, role: user,
 * temperature 0.0, max_tokens 1). VERBATIM — do not paraphrase.
 * `${description}` is the memory statement being scored.
 */
export function importancePrompt(description: string): string {
  return (
    `On the scale of 0 to 9, where 0 is purely mundane (e.g., brushing teeth, making bed) and 9 is ` +
    `extremely poignant (e.g., a break up, college acceptance), rate the likely poignancy of the following piece of memory.\n` +
    `      Memory: ${description}\n` +
    `      Answer on a scale of 0 to 9. Respond with number only, e.g. "5"`
  );
}

/**
 * Reflection prompt (a16z AI Town `reflectOnMemories`, role: user; prompt lines
 * joined by "\n"). VERBATIM — do not paraphrase.
 * `${name}` is the reflecting agent's name; `statements` are numbered memory
 * descriptions ("Statement 0: ...", "Statement 1: ...", ...).
 */
export function reflectionPrompt(
  name: string,
  numberedStatements: string[],
): string {
  const lines: string[] = [
    `[no prose]`,
    `[Output only JSON]`,
    `You are ${name}, statements about you:`,
    ...numberedStatements,
    `What 3 high-level insights can you infer from the above statements?`,
    `Return in JSON format, where the key is a list of input statements that contributed to your insights and value is your insight. Make the response parseable by Typescript JSON.parse() function. DO NOT escape characters or include "\\n" or white space in response.`,
    `Example: [{insight: "...", statementIds: [1,2]}, {insight: "...", statementIds: [1]}, ...]`,
  ];
  return lines.join("\n");
}
