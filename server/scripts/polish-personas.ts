// server/scripts/polish-personas.ts
// WX-FLAVOR-REQ-002b — 一次性人设润色脚本（工具脚本，不进 CI）。
//
// 读取 <worldDir>/config/characters/*.json 的 name/role/appearanceHint/coreMotivation，
// 结合 world.json 的 worldSocialContext/worldDescription，调用真实 LLM（复用
// server/src/llm/llm-client.ts 的 LLMClient + 现有 SIMULATION_* env）批量产出赛博朋克版
// 人设卡，写入 <worldDir>/config/personas.json。
//
// 红线（CLAUDE.md + spec/026）：
//  - LLM 调用失败（网络错误/JSON 解析失败/schema 校验不过）→ 不写文件、不静默降级、不伪造产出，
//    非零退出并打印错误。
//  - 不进 npm run test / npm run verify 自动化路径；纯人工触发。
//  - key 不进日志：只打印是否配置、不打印 key 本身。
//
// 用法：
//   cd server && npx tsx scripts/polish-personas.ts --world-dir ../output/worlds/structure-play
//   （--world-dir 可省略，默认 ../output/worlds/structure-play）

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..", "..");

dotenv.config({ path: path.join(REPO_ROOT, ".env") });

const PersonaCardSchema = z.object({
  speakingStyle: z.string().min(1),
  catchphrases: z.array(z.string().min(1)).min(1).max(3),
  concerns: z.array(z.string().min(1)).min(1).max(3),
  cyberpunkTraits: z.string().min(1),
});

const PolishResponseSchema = z.object({
  personas: z.record(z.string(), PersonaCardSchema),
});

interface CliArgs {
  worldDir: string;
}

function parseArgs(argv: string[]): CliArgs {
  const idx = argv.indexOf("--world-dir");
  const worldDirArg = idx >= 0 ? argv[idx + 1] : undefined;
  const worldDir = worldDirArg
    ? path.resolve(process.cwd(), worldDirArg)
    : path.resolve(REPO_ROOT, "output", "worlds", "structure-play");
  return { worldDir };
}

interface RawCharacterFile {
  id: string;
  name: string;
  role?: string;
  appearanceHint?: string;
  coreMotivation?: string;
}

function loadCharacterSummaries(worldDir: string): RawCharacterFile[] {
  const charactersDir = path.join(worldDir, "config", "characters");
  if (!fs.existsSync(charactersDir)) {
    throw new Error(`未找到角色目录: ${charactersDir}`);
  }
  const files = fs
    .readdirSync(charactersDir)
    .filter((f) => f.endsWith(".json") && f !== "characters-index.json");
  if (files.length === 0) {
    throw new Error(`角色目录为空: ${charactersDir}`);
  }
  return files.map((f) => {
    const raw = JSON.parse(fs.readFileSync(path.join(charactersDir, f), "utf-8"));
    if (!raw.id || !raw.name) {
      throw new Error(`角色档案缺 id/name: ${f}`);
    }
    return {
      id: raw.id,
      name: raw.name,
      role: raw.role,
      appearanceHint: raw.appearanceHint,
      coreMotivation: raw.coreMotivation,
    };
  });
}

interface WorldSummary {
  worldName?: string;
  worldDescription?: string;
  worldSocialContext?: string;
}

function loadWorldSummary(worldDir: string): WorldSummary {
  const worldJsonPath = path.join(worldDir, "config", "world.json");
  if (!fs.existsSync(worldJsonPath)) {
    throw new Error(`未找到 world.json: ${worldJsonPath}`);
  }
  const raw = JSON.parse(fs.readFileSync(worldJsonPath, "utf-8"));
  return {
    worldName: raw.worldName,
    worldDescription: raw.worldDescription,
    worldSocialContext: raw.worldSocialContext,
  };
}

function buildPolishPrompt(world: WorldSummary, characters: RawCharacterFile[]): string {
  const worldBlock = [
    world.worldName ? `世界名：${world.worldName}` : null,
    world.worldDescription ? `世界描述：${world.worldDescription}` : null,
    world.worldSocialContext ? `社会语境：${world.worldSocialContext}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const characterBlocks = characters
    .map(
      (c) =>
        `- id: ${c.id}\n  姓名：${c.name}\n  职业：${c.role ?? "（无）"}\n  外观：${c.appearanceHint ?? "（无）"}\n  核心动机：${c.coreMotivation ?? "（无）"}`,
    )
    .join("\n");

  return `你是一名角色人设编剧。下面是一个世界的设定与其中若干 NPC 的素体档案。
请为每个 NPC 写一份贴合这个世界时代/科技/社会氛围的「人设润色卡」，让他们的说话方式、口头禅、
日常关切、时代特质都自然带有这个世界的质感，且**每个人之间要有辨识度、不可互换**。

## 世界设定
${worldBlock}

## NPC 素体档案
${characterBlocks}

## 输出要求
只输出 JSON，不要附加解释。为**每一个**列出的 NPC id 都生成一条：
\`\`\`json
{
  "personas": {
    "<npc id>": {
      "speakingStyle": "这个人说话的总体方式（一句话，非模板化）",
      "catchphrases": ["口头禅1", "口头禅2"],
      "concerns": ["眼下最在意的事1", "眼下最在意的事2"],
      "cyberpunkTraits": "这个人身上体现这个世界时代特质的具体细节（义体/黑话/工具/习惯等，一句话）"
    }
  }
}
\`\`\`
- catchphrases 1-3 条，concerns 1-3 条。
- 不要出现与这个世界时代/科技/社会设定明显不符的元素（如古代称谓、传统农耕/水乡食物、错误时代的机构或器物）。
- 每个角色的说话方式、口头禅、关切都必须彼此不同，不能只是换了职业名词的同一套模板。`;
}

async function main(): Promise<void> {
  const { worldDir } = parseArgs(process.argv.slice(2));

  if (!fs.existsSync(worldDir)) {
    throw new Error(`worldDir 不存在: ${worldDir}`);
  }

  const apiKey = process.env.SIMULATION_API_KEY ?? "";
  const baseURL = process.env.SIMULATION_BASE_URL ?? "https://openrouter.ai/api/v1";
  const model = process.env.SIMULATION_MODEL ?? "google/gemini-2.5-flash-preview";

  console.log(`[polish-personas] worldDir = ${worldDir}`);
  console.log(`[polish-personas] SIMULATION_API_KEY 已配置: ${apiKey.length > 0}`);
  console.log(`[polish-personas] baseURL = ${baseURL}, model = ${model}`);

  if (!apiKey) {
    throw new Error(
      "SIMULATION_API_KEY 未配置——本脚本只走真实 LLM 路径，缺 key 视为失败，不降级伪造产出。",
    );
  }

  const world = loadWorldSummary(worldDir);
  const characters = loadCharacterSummaries(worldDir);
  const prompt = buildPolishPrompt(world, characters);

  const { LLMClient } = await import("../src/llm/llm-client.js");
  const client = new LLMClient({
    provider: "openai-compatible",
    baseURL,
    apiKey,
    defaultModel: model,
  });

  console.log(`[polish-personas] 调用真实 LLM 润色 ${characters.length} 个 NPC 人设卡……`);

  // 不使用 offline provider（LLMClient 在缺 key/WX_OFFLINE=1 时才走离线替身；本脚本已校验
  // key 非空，且不设 WX_OFFLINE，因此必然走真实网络路径）。调用失败/校验失败均向上抛出，
  // 由 main() 的顶层 catch 打印错误并非零退出——不写文件、不吞异常。
  const result = await client.call({
    messages: [{ role: "user", content: prompt }],
    schema: PolishResponseSchema,
    options: { taskType: "persona_polish" },
  });

  const missingIds = characters
    .map((c) => c.id)
    .filter((id) => !result.data.personas[id]);
  if (missingIds.length > 0) {
    throw new Error(
      `LLM 输出缺少以下 NPC 的人设卡，视为失败，不写文件: ${missingIds.join(", ")}`,
    );
  }

  const personasOut: Record<string, unknown> = {};
  for (const c of characters) {
    personasOut[c.id] = result.data.personas[c.id];
  }

  const outPath = path.join(worldDir, "config", "personas.json");
  fs.writeFileSync(outPath, JSON.stringify(personasOut, null, 2) + "\n", "utf-8");
  console.log(`[polish-personas] 已写入 ${outPath}`);
  console.log(`[polish-personas] 用量：prompt=${result.usage.promptTokens} completion=${result.usage.completionTokens}`);
}

main().catch((err) => {
  console.error(`[polish-personas] 失败: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
