// server/src/agent-brain/memory/gossip.ts
// WX-GOSSIP-REQ-001/002/003/004 — 确定性八卦兜底 + 溯源代际计算 + "听说"保真前缀 + 近似复读检测。
// 全部纯函数：无 IO、无挂钟、无未播种随机；同输入 → 逐字节同输出。
// Spec: spec/021-living-town-gossip.md.

import type { MemoryEntry } from "../../types/character.js";

/* ----------------------------------------------------------------------- *
 * WX-GOSSIP-REQ-001 — 确定性八卦兜底
 * ----------------------------------------------------------------------- */

/** FNV-1a-ish string hash → 32-bit unsigned. Stable across platforms/runs. */
export function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** 打破并列 importance 平局用的确定性种子（不引入 Math.random / 挂钟）。 */
export function gossipSeed(
  worldSeed: number | string,
  aId: string,
  bId: string,
  gameDay: number,
): number {
  return hashString(`${worldSeed}|${aId}|${bId}|${gameDay}`) >>> 0;
}

/** 归一化文本用于等价内容比较：trim + 折叠空白 + 转小写。 */
function normalizeContent(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

const HEARSAY_PREFIXES = ["听说", "据说"];

/** 去除已有的"听说/据说"前缀（含紧随其后的逗号/顿号），用于等价内容比较时穿透转述外壳。 */
function stripHearsayPrefix(text: string): string {
  const trimmed = text.trim();
  for (const p of HEARSAY_PREFIXES) {
    if (trimmed.startsWith(p)) {
      return trimmed.slice(p.length).replace(/^[，,、\s]+/, "");
    }
  }
  return trimmed;
}

/**
 * 判定两条记忆内容是否"等价"（用于防止把对方已知晓的事又讲一遍）：
 * - 归一化后完全相等；或
 * - a 是转述（含听说/据说前缀），去除前缀后与 b 的归一化内容相等（防止把 B 转述给 A 的
 *   关于 B 自己的事，再传回给 B）。对称地也检查 b 去前缀后与 a 相等。
 */
export function isEquivalentContent(a: string, b: string): boolean {
  const normA = normalizeContent(a);
  const normB = normalizeContent(b);
  if (normA === normB) return true;
  if (normalizeContent(stripHearsayPrefix(a)) === normB) return true;
  if (normA === normalizeContent(stripHearsayPrefix(b))) return true;
  return false;
}

/**
 * 从 myMemories 中选出 importance 最高、且与 theirMemories 中任何一条都不构成"等价内容"的记忆。
 * 并列时按 id 字典序稳定排序（确定性打破平局，不依赖 Map/数组遍历顺序）。
 * 找不到候选（对方已知晓一切 / 我方无记忆）→ null。
 */
export function pickGossipCandidate(
  myMemories: MemoryEntry[],
  theirMemories: MemoryEntry[],
): MemoryEntry | null {
  if (myMemories.length === 0) return null;

  const sorted = [...myMemories].sort((a, b) => {
    if (b.importance !== a.importance) return b.importance - a.importance;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  for (const candidate of sorted) {
    const alreadyKnown = theirMemories.some((theirs) =>
      isEquivalentContent(candidate.content, theirs.content),
    );
    if (!alreadyKnown) return candidate;
  }

  return null;
}

/* ----------------------------------------------------------------------- *
 * WX-GOSSIP-REQ-002 — 溯源代际计算
 * ----------------------------------------------------------------------- */

export interface Provenance {
  sourceCharacterId: string;
  viaCharacterId: string;
  generation: number;
}

/**
 * 给定"转述来源那条记忆"（若 viaId 是亲历者本人告知的，则 undefined 或非 hearsay），
 * 计算新生成的 hearsay 应带的溯源三元组。
 * - existingViaMemory 缺失或非 hearsay（via 是亲历者）→ { source: viaId, via: viaId, generation: 1 }。
 * - existingViaMemory 是 hearsay 且有 generation → generation+1，source 沿用其 sourceCharacterId。
 * - existingViaMemory.generation 缺失（旧数据）→ 保守视为 1，结果 generation=2。
 */
export function computeGeneration(
  existingViaMemory: MemoryEntry | undefined,
  viaId: string,
): Provenance {
  if (!existingViaMemory || existingViaMemory.type !== "hearsay") {
    return { sourceCharacterId: viaId, viaCharacterId: viaId, generation: 1 };
  }
  const priorGeneration =
    existingViaMemory.generation === undefined ? 1 : existingViaMemory.generation;
  return {
    sourceCharacterId: existingViaMemory.sourceCharacterId ?? viaId,
    viaCharacterId: viaId,
    generation: priorGeneration + 1,
  };
}

export interface FallbackHearsay extends Provenance {
  content: string;
  /** 被选中的候选记忆 id（便于调用方/测试追溯来源记忆）。 */
  sourceMemoryId: string;
  /**
   * 源记忆自身携带的 tags（如 god/whisper 注入时打的传播用 tag）。
   * WX-GOSSIP-REQ-005 扩散度量端点按 tag 精确匹配检索记忆，若不透传这些 tag，
   * 传播链路会在第一跳就断link——调用方应将其并入新写入 hearsay 记忆的 tags。
   */
  sourceTags: string[];
}

/**
 * 给定听者已有记忆 + 说话人已有记忆，选一条候选并打包成待写入听者记忆库的 hearsay。
 * 找不到候选 → null。
 */
export function buildFallbackHearsay(params: {
  speakerId: string;
  speakerMemories: MemoryEntry[];
  listenerMemories: MemoryEntry[];
}): FallbackHearsay | null {
  const candidate = pickGossipCandidate(params.speakerMemories, params.listenerMemories);
  if (!candidate) return null;

  const provenance = computeGeneration(
    candidate.type === "hearsay" ? candidate : undefined,
    params.speakerId,
  );

  return {
    content: formatHearsayContent(candidate.content),
    sourceMemoryId: candidate.id,
    sourceTags: candidate.tags,
    ...provenance,
  };
}

export interface GossipExchangeResult {
  /** 说话人 b 告诉 a 的 hearsay（写入 a 的记忆库）；无候选则 null。 */
  toA: FallbackHearsay | null;
  /** 说话人 a 告诉 b 的 hearsay（写入 b 的记忆库）；无候选则 null。 */
  toB: FallbackHearsay | null;
}

/**
 * 确定性八卦交换：双方各自把「自己 importance 最高、对方尚未持有」的记忆讲给对方听。
 * 纯函数，无 IO；同输入 → 同输出。`worldSeed`/`gameDay` 目前只用于文档化调用方可复现性
 * （候选排序已用 id 字典序稳定打破平局，不依赖额外随机数），保留参数以便未来扩展。
 */
export function runDeterministicGossipExchange(params: {
  worldSeed: number | string;
  gameDay: number;
  a: { id: string; memories: MemoryEntry[] };
  b: { id: string; memories: MemoryEntry[] };
}): GossipExchangeResult {
  // 确定性打破平局种子：当前候选选择已用 id 字典序稳定排序，这里计算仅用于未来可能的随机化
  // 扩展点占位（保持纯函数、不引入 Math.random）。
  void gossipSeed(params.worldSeed, params.a.id, params.b.id, params.gameDay);

  const toA = buildFallbackHearsay({
    speakerId: params.b.id,
    speakerMemories: params.b.memories,
    listenerMemories: params.a.memories,
  });
  const toB = buildFallbackHearsay({
    speakerId: params.a.id,
    speakerMemories: params.a.memories,
    listenerMemories: params.b.memories,
  });

  return { toA, toB };
}

/* ----------------------------------------------------------------------- *
 * WX-GOSSIP-REQ-003 — "听说"保真前缀
 * ----------------------------------------------------------------------- */

/**
 * 若 rawContent 尚未以"听说"/"据说"开头 → 前缀"听说，"；已带前缀则原样返回（幂等）。
 */
export function formatHearsayContent(rawContent: string): string {
  const trimmed = rawContent.trim();
  for (const p of HEARSAY_PREFIXES) {
    if (trimmed.startsWith(p)) return trimmed;
  }
  return `听说，${trimmed}`;
}

/* ----------------------------------------------------------------------- *
 * WX-GOSSIP-REQ-004 — 防复读（近似重复检测）
 * ----------------------------------------------------------------------- */

/** trim + 折叠空白 + 去首尾标点 + 转小写，用于复读比较。 */
export function normalizeForRepeatCheck(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^[。，、！？!?.,;；:："“”'’]+|[。，、！？!?.,;；:："“”'’]+$/g, "");
}

/** 生成归一化文本的 bigram（相邻双字符）集合。空/单字符文本回退为整串一个元素的集合。 */
function bigramSet(text: string): Set<string> {
  const set = new Set<string>();
  if (text.length < 2) {
    if (text.length === 1) set.add(text);
    return set;
  }
  for (let i = 0; i < text.length - 1; i++) {
    set.add(text.slice(i, i + 2));
  }
  return set;
}

/** Dice 系数：2*|A∩B| / (|A|+|B|)。 */
function diceCoefficient(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const x of a) {
    if (b.has(x)) intersection++;
  }
  return (2 * intersection) / (a.size + b.size);
}

/**
 * 候选文本是否与 recentBySpeaker 中任意一条构成"近似重复"（Dice 系数 ≥ threshold）。
 * 空输入 → false。
 */
export function isNearRepeat(
  candidate: string,
  recentBySpeaker: string[],
  threshold = 0.86,
): boolean {
  const normCandidate = normalizeForRepeatCheck(candidate);
  if (normCandidate.length === 0) return false;
  const candidateGrams = bigramSet(normCandidate);

  for (const prior of recentBySpeaker) {
    const normPrior = normalizeForRepeatCheck(prior);
    if (normPrior.length === 0) continue;
    if (normPrior === normCandidate) return true;
    const sim = diceCoefficient(candidateGrams, bigramSet(normPrior));
    if (sim >= threshold) return true;
  }
  return false;
}

/** 离线/确定性占位台词的白名单标签：本就模板化、允许重复，不应被复读检测误伤。 */
const REPEAT_GUARD_WHITELIST_TAGS = ["offline", "deterministic"];

/**
 * 是否应强制该轮对话进入收尾（复读检测触发）。白名单 tags（离线/确定性占位）恒 false。
 * 否则取 transcript 中同一 speaker 的最近 N=6 条 content 做近似重复比较。
 */
export function shouldForceWindDown(
  speaker: string,
  candidateContent: string,
  transcript: { speaker: string; content: string }[],
  tags?: string[],
): boolean {
  if (tags && tags.some((t) => REPEAT_GUARD_WHITELIST_TAGS.includes(t))) {
    return false;
  }
  const recent = transcript
    .filter((t) => t.speaker === speaker)
    .slice(-6)
    .map((t) => t.content);
  return isNearRepeat(candidateContent, recent);
}

/** 门控：WX_AGENT_BRAIN=1 时启用确定性八卦兜底（默认关，保持 baseline 不变）。 */
export function isDeterministicGossipEnabled(): boolean {
  return process.env.WX_AGENT_BRAIN === "1";
}
