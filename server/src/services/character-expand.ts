// server/src/services/character-expand.ts
// WX-ADDCHAR-REQ-001（spec/032 §1）—— 一句话人设扩写：用户一句话 blurb + 世界观上下文
// (worldMetadata) → 结构化 CharacterDraft 草案。LLM 只产人设文案（性格/外貌/动机/说话
// 风格/初始记忆/为什么加入某势力的一句话），势力只能从 existingFactionIds 里选一个已存在
// 的 id，不允许 LLM 发明新势力（WX-SEC-REQ-001：LLM 永不直接改权威状态；从"草案"落成真正
// 的角色内存态/磁盘文件，全部是 CharacterManager.addProfile + API 路由的确定性代码，见
// character-manager.ts / api/routes/characters.ts）。
//
// 有 key 时：走 server 已有的通用 LLM 客户端封装（llm/llm-client.ts 的 LLMClient，结构化
// 输出 + zod 校验 + 重试）。
// 无 key / WX_OFFLINE=1 时：**不**借道 LLMClient 的通用离线兜底（llm/offline-provider.ts 对
// 未显式覆盖的 taskType 只会按 zod schema 合成"占位"文本，无法满足本 requirement"关键词匹配
// 产出有意义文案"的验收要求），而是走本文件自己的确定性关键词匹配 + 哈希选势力（镜像
// server/src/core/trait-library.ts#traitsFor 的"关键词匹配 + 哈希兜底"思路，不是复用其
// TRAIT_LIBRARY 数据本身——本 requirement 需要的是人设文案关键词库，不是性格 trait 库）。

import { z } from "zod";
import { LLMClient } from "../llm/llm-client.js";
import { isOfflineLLM } from "../llm/offline-provider.js";
import { fnv1aHex } from "../core/trait-library.js";
import type { WorldFactionConfig } from "../types/index.js";

/**
 * 世界观上下文子集（`config/world.json` 的 `metadata` 字段里跟人设扩写相关的部分）。
 * 调用方（API 路由）从 `loadWorldConfig().metadata` 里挑出这几个字段传入，其余
 * metadata 字段（timeConfig/mapPlan 等）与人设扩写无关，不在此类型里出现。
 */
export interface ExpandWorldMetadata {
  worldDescription?: string;
  worldSocialContext?: string;
  factions?: WorldFactionConfig[];
  worldBlurb?: string;
}

export interface CharacterDraft {
  role: string;
  personality: string;
  appearance: string;
  motivation: string;
  socialStyle: string;
  initialMemories: string[];
  factionId?: string;
  factionReason?: string;
}

export interface ExpandCharacterBlurbParams {
  blurb: string;
  worldMetadata?: ExpandWorldMetadata;
  existingFactionIds: string[];
  /** 供测试注入假 LLMClient；缺省 `new LLMClient()`（从 env 读取真实 key 或落入离线判定）。 */
  llmClient?: LLMClient;
}

const CharacterDraftSchema = z.object({
  role: z.string().min(1),
  personality: z.string().min(1),
  appearance: z.string().min(1),
  motivation: z.string().min(1),
  socialStyle: z.string().min(1),
  initialMemories: z.array(z.string().min(1)).min(1).max(5),
  factionId: z.string().optional(),
  factionReason: z.string().optional(),
});

/**
 * WX-ADDCHAR-REQ-001 — 一句话 + 世界观上下文 → 完整 CharacterProfile 草案。
 * 同输入（blurb + existingFactionIds 相同）两次调用离线路径逐字段一致（AC-001a）；
 * `existingFactionIds` 为空数组时输出不含 `factionId`/`factionReason`（AC-001b）；
 * 在线路径若 LLM 返回不存在的 `factionId`，规整后整体丢弃势力字段，其余字段原样保留（AC-001c）。
 */
export async function expandCharacterBlurb(
  params: ExpandCharacterBlurbParams,
): Promise<CharacterDraft> {
  const { blurb, worldMetadata, existingFactionIds } = params;
  const client = params.llmClient ?? new LLMClient();

  if (isOfflineLLM(client.getConfig())) {
    return buildOfflineDraft(blurb, existingFactionIds);
  }

  const draft = await callLLMForDraft(client, blurb, worldMetadata, existingFactionIds);
  return sanitizeFactionField(draft, existingFactionIds);
}

/**
 * 校验：`factionId`（若有）必须在 `existingFactionIds` 集合里，否则整体丢弃势力两个字段
 * （factionId + factionReason，二者是一体的——留着一个没有 factionId 的 factionReason 是
 * 无意义的叙事残留）。镜像 `orchestrator/src/world-design-utils.mjs#normalizeWorldDesign`
 * 对非法 giverId/targetId 的处理纪律："必须是真实 id，否则该字段/该段整体回退"，不是拒绝
 * 整个请求。
 */
function sanitizeFactionField(draft: CharacterDraft, existingFactionIds: string[]): CharacterDraft {
  if (draft.factionId === undefined) return draft;
  if (existingFactionIds.includes(draft.factionId)) return draft;
  const { factionId: _droppedFactionId, factionReason: _droppedReason, ...rest } = draft;
  return rest;
}

async function callLLMForDraft(
  client: LLMClient,
  blurb: string,
  worldMetadata: ExpandWorldMetadata | undefined,
  existingFactionIds: string[],
): Promise<CharacterDraft> {
  const contextLines: string[] = [];
  if (worldMetadata?.worldDescription) {
    contextLines.push(`世界背景：${worldMetadata.worldDescription}`);
  }
  if (worldMetadata?.worldSocialContext) {
    contextLines.push(`社会氛围：${worldMetadata.worldSocialContext}`);
  }
  if (worldMetadata?.worldBlurb) {
    contextLines.push(`世界简介：${worldMetadata.worldBlurb}`);
  }

  let factionInstruction = "";
  if (existingFactionIds.length > 0) {
    const factionLines = (worldMetadata?.factions ?? [])
      .filter((f) => existingFactionIds.includes(f.id))
      .map((f) => `  - ${f.id}: ${f.name ?? f.id}${f.description ? `（${f.description}）` : ""}`)
      .join("\n");
    factionInstruction =
      `\n现有势力（如果这个角色适合加入其中一个，从下面列表里选一个真实 id 填入 ` +
      `factionId，并给一句 factionReason 说明理由；如果都不合适，就不要输出 factionId/` +
      `factionReason 这两个字段）：\n${factionLines || existingFactionIds.map((id) => `  - ${id}`).join("\n")}`;
  }

  const prompt =
    `你是一个 AI 世界的角色设计师。玩家给了一句话人物设定，请把它扩写成一个完整的角色草案。\n\n` +
    `${contextLines.length > 0 ? `${contextLines.join("\n")}\n\n` : ""}` +
    `玩家的一句话设定：${blurb}` +
    `${factionInstruction}\n\n` +
    `请以 JSON 格式输出：{ "role": "职业/身份", "personality": "性格描写", ` +
    `"appearance": "外貌描写", "motivation": "内心动机", "socialStyle": "说话/社交风格", ` +
    `"initialMemories": ["1-3条初始记忆/背景片段"]` +
    `${existingFactionIds.length > 0 ? `, "factionId": "可选，见上面势力列表", "factionReason": "可选，一句话理由"` : ""} }`;

  const result = await client.call({
    messages: [{ role: "user", content: prompt }],
    schema: CharacterDraftSchema,
    options: { taskType: "character_expand" },
  });

  return result.data;
}

// ---------------------------------------------------------------------------
// 离线确定性兜底（WX-ADDCHAR-AC-001a/b）—— 纯函数：零 I/O、零 Math.random()/Date.now()，
// 只依赖入参，保证同输入两次调用逐字段一致。
// ---------------------------------------------------------------------------

interface OfflineKeywordEntry {
  /** 关键词命中列表（zh/en 混合，镜像 trait-library.ts#Trait.match 的写法）。 */
  match: string[];
  role: string;
  personality: string;
  appearance: string;
  motivation: string;
  socialStyle: string;
}

/**
 * 固定关键词 → 人设文案模板库。不是 trait-library.ts 的 TRAIT_LIBRARY（那是性格特质，供
 * 对话语气/Mood 消费），这是一套独立的"一句话人设关键词 → 职业向人设草案"模板，只服务本
 * requirement 的离线兜底。命中第一条即用；未命中任何关键词则用下面的固定通用模板
 * （"换一套等价的确定性文本模板"，而不是勉强套用某个不相关的 trait）。
 */
const OFFLINE_KEYWORD_LIBRARY: OfflineKeywordEntry[] = [
  {
    match: ["商", "贩", "生意", "merchant", "trader", "vendor"],
    role: "商贩",
    personality: "精明市侩，善于察言观色，谈起买卖眼睛发亮。",
    appearance: "衣着整洁但不张扬，腰间总挂着个鼓鼓的钱袋。",
    motivation: "多赚点钱，把生意做大做稳。",
    socialStyle: "健谈热络，见人自来熟",
  },
  {
    match: ["兵", "卫", "守", "guard", "soldier", "warrior"],
    role: "护卫",
    personality: "警惕而尽责，不苟言笑，对危险高度敏感。",
    appearance: "身形挺拔，衣着朴素但收拾利落，随身带着趁手的家伙。",
    motivation: "守住自己该守的地方，不出岔子。",
    socialStyle: "话不多，问一句答一句",
  },
  {
    match: ["医", "郎中", "大夫", "healer", "doctor"],
    role: "郎中",
    personality: "耐心细致，说话慢条斯理，习惯先安抚人心再看病。",
    appearance: "穿着干净的布衣，随身背着药箱。",
    motivation: "治病救人，攒下点口碑与积蓄。",
    socialStyle: "温和体贴，容易让人放松戒备",
  },
  {
    match: ["猎", "hunter"],
    role: "猎人",
    personality: "沉稳独立，习惯独自行动，不太信任陌生人。",
    appearance: "皮肤晒得黝黑，衣服上带着风霜痕迹。",
    motivation: "靠自己的本事过活，不欠任何人。",
    socialStyle: "沉默寡言，熟络后才多话",
  },
  {
    match: ["农", "种地", "farmer"],
    role: "农夫",
    personality: "朴实勤恳，不多计较，日子过得踏实。",
    appearance: "手上有常年劳作留下的老茧，衣着简朴。",
    motivation: "把地种好，一家人有口饭吃。",
    socialStyle: "随和自然，爱唠家常",
  },
];

const OFFLINE_ROLE_FALLBACK = "居民";
const OFFLINE_PERSONALITY_FALLBACK = "性子还算平和，不主动惹事，也不轻易退让。";
const OFFLINE_APPEARANCE_FALLBACK = "样貌普通，站在人群里并不起眼，但眼神里透着一股说不清的劲儿。";
const OFFLINE_MOTIVATION_FALLBACK = "想在这个世界里，安稳地活出自己的样子。";
const OFFLINE_SOCIALSTYLE_FALLBACK = "不冷不热，看人下菜碟";

function buildOfflineDraft(blurb: string, existingFactionIds: string[]): CharacterDraft {
  const safeBlurb = blurb ?? "";
  const haystack = safeBlurb.toLowerCase();
  const matched = OFFLINE_KEYWORD_LIBRARY.find((entry) =>
    entry.match.some((kw) => haystack.includes(kw.toLowerCase())),
  );

  const draft: CharacterDraft = {
    role: matched?.role ?? OFFLINE_ROLE_FALLBACK,
    personality: matched?.personality ?? OFFLINE_PERSONALITY_FALLBACK,
    appearance: matched?.appearance ?? OFFLINE_APPEARANCE_FALLBACK,
    motivation: matched?.motivation ?? OFFLINE_MOTIVATION_FALLBACK,
    socialStyle: matched?.socialStyle ?? OFFLINE_SOCIALSTYLE_FALLBACK,
    initialMemories: [
      `离线占位记忆：还记得当初为什么来到这里——${safeBlurb.trim() || "说不清楚，但总归是来了"}。`,
    ],
  };

  if (existingFactionIds.length > 0) {
    const idx = parseInt(fnv1aHex(safeBlurb), 16) % existingFactionIds.length;
    const pickedFactionId = existingFactionIds[idx];
    draft.factionId = pickedFactionId;
    draft.factionReason = `离线占位：这一身本事和作风，跟「${pickedFactionId}」的路子对得上。`;
  }

  return draft;
}
