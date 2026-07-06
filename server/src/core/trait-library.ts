// server/src/core/trait-library.ts
// WX-TRAIT-REQ-001 — 性格特质(Trait) 确定性库（镜像 orchestrator/src/faction-library.mjs
// 的"确定性库 + 关键词匹配 + 哈希兜底"模式，用 TypeScript 落在 server 侧，因为被运行时代码
// （§2 dialogue-generator.ts 的离线兜底分支）消费，不是造世界期的一次性 mjs 脚本）。
//
// 纯函数：不使用 Math.random()/Date.now()/任何挂钟或随机源，只依赖输入参数。
// 零 I/O、零 LLM 调用（WX-SEC-REQ-001：LLM 永不直接改权威状态，trait 分配全程确定性代码）。

export interface Trait {
  id: string;
  name: string;
  description: string;
  /**
   * 供未来 Mood 系统（spec/031 §3/§4，WX-MOOD-REQ-001/002，本轮不实现）使用的阈值修正。
   * 小范围数值（约 -10..+10），本 requirement 只定义数据结构，当前无消费方。
   */
  moodThresholdModifier: number;
  /** 供 §2（WX-TRAIT-REQ-002）对话语气/离线模板分支使用的一句话语气提示。 */
  dialogueToneHint: string;
  /** 关键词命中列表（zh/en 混合），镜像 occupations.mjs#OCCUPATIONS 的 match 写法。 */
  match: string[];
}

/**
 * 固定 12 个 trait，zh/en 双语文案（name/description/dialogueToneHint 用 "zh / en" 拼接，
 * 与 faction-library.mjs 按 contentLanguage 整体二选一不同：trait 文案较短，双语并存不影响
 * 可读性，且避免 traitsFor 签名再多引入一个 contentLanguage 参数——调用方目前均未按语言分流
 * trait 展示，本 requirement 的验收标准也只要求 id 集合正确，不要求单语言输出）。
 */
export const TRAIT_LIBRARY: Trait[] = [
  {
    id: "trait_optimistic",
    name: "乐观 / Optimistic",
    description: "总能看到事情好的一面，不轻易气馁。",
    moodThresholdModifier: 4,
    dialogueToneHint: "语气偏轻快、爱往好处想，即使抱怨也带着一点自嘲的乐呵。",
    match: ["乐观", "开朗", "阳光", "积极", "optimist", "cheerful", "upbeat"],
  },
  {
    id: "trait_irritable",
    name: "暴躁 / Irritable",
    description: "容易被小事激怒，说话冲、耐心短。",
    moodThresholdModifier: -6,
    dialogueToneHint: "语气冲、没耐心，容易把不满直接说出口，甚至打断对方。",
    match: ["暴躁", "易怒", "火爆", "急躁", "irritable", "hot-tempered", "temper"],
  },
  {
    id: "trait_sensitive",
    name: "敏感 / Sensitive",
    description: "对他人情绪和言外之意格外敏锐，也容易受伤。",
    moodThresholdModifier: -3,
    dialogueToneHint: "说话前会先掂量对方的反应，容易因一句无心的话而受伤或多想。",
    match: ["敏感", "细腻", "多愁善感", "sensitive", "delicate", "touchy"],
  },
  {
    id: "trait_resilient",
    name: "坚韧 / Resilient",
    description: "遇事沉得住气，挫折面前不轻易动摇。",
    moodThresholdModifier: 6,
    dialogueToneHint: "语气沉稳、不轻易抱怨，谈到困难时更像是在陈述事实而非诉苦。",
    match: ["坚韧", "坚强", "顽强", "resilient", "tough", "steadfast"],
  },
  {
    id: "trait_suspicious",
    name: "多疑 / Suspicious",
    description: "习惯性怀疑他人动机，不轻易信任。",
    moodThresholdModifier: -4,
    dialogueToneHint: "说话留一手，喜欢反问、试探对方的真实意图，不轻易交底。",
    match: ["多疑", "戒备", "疑心", "suspicious", "wary", "distrustful"],
  },
  {
    id: "trait_warm",
    name: "热情 / Warm",
    description: "待人热络主动，容易和人熟络起来。",
    moodThresholdModifier: 3,
    dialogueToneHint: "语气热络主动，喜欢关心对方近况、主动搭话延续话题。",
    match: ["热情", "热络", "外向", "warm", "friendly", "outgoing"],
  },
  {
    id: "trait_reticent",
    name: "寡言 / Reticent",
    description: "话不多，习惯用简短的话回应。",
    moodThresholdModifier: 0,
    dialogueToneHint: "回应简短、惜字如金，很少主动展开话题。",
    match: ["寡言", "沉默", "内向", "reticent", "quiet", "taciturn"],
  },
  {
    id: "trait_grudge_holder",
    name: "记仇 / Grudge-holder",
    description: "对过去的冒犯记得很清楚，不容易释怀。",
    moodThresholdModifier: -5,
    dialogueToneHint: "提到过节时语气会明显变冷，偶尔话里带刺地翻旧账。",
    match: ["记仇", "小气", "斤斤计较", "grudge", "resentful", "unforgiving"],
  },
  {
    id: "trait_forgetful",
    name: "健忘 / Forgetful",
    description: "常常记不住细节，说话偶尔前后对不上。",
    moodThresholdModifier: 1,
    dialogueToneHint: "偶尔会想不起细节、说漏一半又重新想，语气带点迷糊。",
    match: ["健忘", "糊涂", "丢三落四", "forgetful", "absent-minded", "scatterbrained"],
  },
  {
    id: "trait_timid",
    name: "胆小 / Timid",
    description: "容易紧张、遇事退缩，不敢当面冲突。",
    moodThresholdModifier: -2,
    dialogueToneHint: "语气小心翼翼，遇到冲突话题容易退让或转移话题。",
    match: ["胆小", "怯懦", "畏缩", "timid", "fearful", "meek"],
  },
  {
    id: "trait_diligent",
    name: "勤恳 / Diligent",
    description: "做事踏实认真，说话也偏务实。",
    moodThresholdModifier: 2,
    dialogueToneHint: "语气务实、聊起来容易绕回手头的事，不太说空话。",
    match: ["勤恳", "勤劳", "踏实", "diligent", "hardworking", "industrious"],
  },
  {
    id: "trait_humorous",
    name: "诙谐 / Humorous",
    description: "爱开玩笑，习惯用幽默化解尴尬。",
    moodThresholdModifier: 3,
    dialogueToneHint: "喜欢插科打诨、用一句玩笑带过严肃话题，气氛尴尬时更明显。",
    match: ["诙谐", "幽默", "爱开玩笑", "humorous", "witty", "funny"],
  },
];

const TRAIT_ID_SET = new Set(TRAIT_LIBRARY.map((t) => t.id));
const TRAIT_BY_ID = new Map(TRAIT_LIBRARY.map((t) => [t.id, t]));

export function isKnownTraitId(id: string): boolean {
  return TRAIT_ID_SET.has(id);
}

/**
 * WX-MOOD-REQ-002（spec/031 §4）—— 纯函数：给定角色的 trait id 数组，求其
 * `moodThresholdModifier` 之和，供 `mood.ts#effectiveThresholds` 的 `thresholdModifierSum`
 * 参数消费。未知 trait id（理论上不会发生）贡献 0，不抛错。空/undefined → 0。
 */
export function thresholdModifierSumFor(traits: string[] | undefined): number {
  if (!traits || traits.length === 0) return 0;
  let sum = 0;
  for (const id of traits) {
    const trait = TRAIT_BY_ID.get(id);
    if (trait) sum += trait.moodThresholdModifier;
  }
  return sum;
}

/**
 * 每个 trait 对应的一小组固定离线兜底台词（每 trait 2-3 句），供 §2
 * （WX-TRAIT-REQ-002）dialogue-generator.ts 的离线兜底分支按确定性哈希选用。
 * 纯数据，zh 文案（离线兜底台词本就是短占位句，不做双语区分，镜像现状
 * "……（离线占位台词）" 单语言占位的定位）。
 */
export const traitFallbackLines: Record<string, string[]> = {
  trait_optimistic: [
    "先别急，说不定事情没那么糟。",
    "嗯，往好处想，总会过去的。",
    "这样也不错，至少还有盼头。",
  ],
  trait_irritable: [
    "行了行了，说重点。",
    "别绕弯子了，烦。",
    "少说两句吧，我现在没耐心听。",
  ],
  trait_sensitive: [
    "……你不是那个意思吧？",
    "算了，我多想了。",
    "你刚那句话，我有点在意。",
  ],
  trait_resilient: [
    "没什么大不了，扛过去就是了。",
    "这点事，还压不垮我。",
    "该怎么办就怎么办，急也没用。",
  ],
  trait_suspicious: [
    "你为什么突然问这个？",
    "先说清楚，你想干什么。",
    "这话听着不像实话。",
  ],
  trait_warm: [
    "哎，你最近还好吗？",
    "来来来，坐下说，别站着。",
    "有什么事尽管找我，别客气。",
  ],
  trait_reticent: [
    "嗯。",
    "……知道了。",
    "没什么好说的。",
  ],
  trait_grudge_holder: [
    "上次的事，我还记着呢。",
    "哼，你还有脸提这个。",
    "这笔账，我可没忘。",
  ],
  trait_forgetful: [
    "咦，我刚要说什么来着……",
    "等等，我又忘了。",
    "这事我好像听过，具体记不清了。",
  ],
  trait_timid: [
    "呃……我不太确定该不该说。",
    "算了，还是别多说了。",
    "我、我没别的意思……",
  ],
  trait_diligent: [
    "先把手头的事忙完再说。",
    "闲话少说，活还没干完呢。",
    "这个等我忙完这阵子再聊。",
  ],
  trait_humorous: [
    "哈，说得跟真的似的。",
    "行吧行吧，逗你玩的。",
    "别这么严肃嘛，笑一个。",
  ],
};

/** 纯函数 FNV-1a 哈希（不依赖挂钟/随机），保证同输入 → 同输出。
 *  镜像 orchestrator/src/faction-library.mjs#fnv1aHex 同款种子化手法。 */
export function fnv1aHex(str: string): string {
  let h = 0x811c9dc5;
  const s = String(str ?? "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function fnv1aInt(str: string): number {
  return parseInt(fnv1aHex(str), 16);
}

const MAX_TRAITS = 3;
const FALLBACK_MIN_TRAITS = 1;
const FALLBACK_MAX_TRAITS = 2;

/**
 * 纯函数：为角色确定性分配 1-3 个 trait id。
 * - 先按关键词匹配 personality + motivation 文本（不区分大小写，镜像
 *   occupations.mjs#occupationFor 的关键词匹配写法）；
 * - 命中数 > MAX_TRAITS 时，用 fnv1aHex(seed) 确定性地从命中集合里选 3 个；
 * - 命中数为 0 时，用同一哈希从整个 TRAIT_LIBRARY 里确定性选 1-2 个兜底（保证非空）。
 * 同输入必产同输出（WX-TRAIT-AC-001a）。
 */
export function traitsFor(personality: string, motivation: string, seed: string): string[] {
  const haystack = `${personality ?? ""} ${motivation ?? ""}`.toLowerCase();

  const matched = TRAIT_LIBRARY.filter((trait) =>
    trait.match.some((kw) => haystack.includes(kw.toLowerCase())),
  );

  if (matched.length > 0) {
    if (matched.length <= MAX_TRAITS) {
      return matched.map((t) => t.id);
    }
    // 命中数超上限：确定性地从命中集合里选 MAX_TRAITS 个（不重复），按哈希打乱后取前 N。
    return pickDeterministic(matched, MAX_TRAITS, `${seed}|trait_match`).map((t) => t.id);
  }

  // 兜底：命中数为 0，从整个库里确定性选 1-2 个。
  const count = FALLBACK_MIN_TRAITS + (fnv1aInt(`${seed}|trait_fallback_count`) % (FALLBACK_MAX_TRAITS - FALLBACK_MIN_TRAITS + 1));
  return pickDeterministic(TRAIT_LIBRARY, count, `${seed}|trait_fallback`).map((t) => t.id);
}

/**
 * 确定性地从 pool 中不重复选出 n 个元素：对每个元素算 `${seed}|${index}` 的哈希，
 * 按哈希值排序后取前 n 个。同输入必产同输出，不同 seed 大概率产出不同选择。
 */
function pickDeterministic<T>(pool: T[], n: number, seed: string): T[] {
  const withHash = pool.map((item, index) => ({
    item,
    hash: fnv1aInt(`${seed}|${index}`),
  }));
  withHash.sort((a, b) => a.hash - b.hash);
  return withHash.slice(0, Math.min(n, pool.length)).map((w) => w.item);
}

/**
 * WX-TRAIT-REQ-002 — 从给定角色的 traits 中，用确定性哈希选一句离线兜底台词。
 * 取 traits[0]（若有）对应的 traitFallbackLines 池；traits 为空或 traits[0] 不在库中
 * （理论上不会发生，因为 traitsFor 恒产合法 id）时返回 undefined，调用方应回退通用模板。
 *
 * @param characterId 角色 id
 * @param traits 该角色的 trait id 数组
 * @param callSeed 每次调用的额外种子片段（如 tick/对话序号），保证同一角色不同轮次可能选到
 *   不同句子，但同一 (characterId, traits, callSeed) 两次调用逐字一致（WX-TRAIT-AC-002c）。
 */
export function pickTraitFallbackLine(
  characterId: string,
  traits: string[] | undefined,
  callSeed: string,
): string | undefined {
  if (!traits || traits.length === 0) return undefined;
  const traitId = traits[0];
  const pool = traitFallbackLines[traitId];
  if (!pool || pool.length === 0) return undefined;
  const idx = fnv1aInt(`${characterId}|${traitId}|${callSeed}`) % pool.length;
  return pool[idx];
}

/**
 * WX-MOOD-REQ-002（spec/031 §4，轻度阈值）—— "情绪低落"离线兜底台词池：不挂在任何 trait 下，
 * 单独由 mood < minor 阈值触发，与 trait 语气分支并列、互相独立（additive）。
 * 纯数据，zh 文案，2-3 句，风格上是"提不起精神/不想多说"的低落语气，与既有各 trait 句池
 * 同一定位（短占位句，不做双语区分）。
 */
export const lowMoodFallbackLines: string[] = [
  "……没什么心情说话，将就听吧。",
  "唉，今天提不起精神，凑合聊两句。",
  "算了，心里堵得慌，随便说说吧。",
];

/**
 * WX-MOOD-REQ-002 — 从 `lowMoodFallbackLines` 池中用确定性哈希选一句"情绪低落"离线兜底台词。
 * 与 `pickTraitFallbackLine` 并列的独立函数（而非扩展其签名）：mood 触发与 trait 触发是两个
 * 完全独立的候选池，各自判定各自的门槛（trait 恒非空、mood 只在低于 minor 时才生效），合并成
 * 一个函数会让"该走哪条候选池"的分支逻辑和门槛判断混在一次调用里，测试也更难单独断言各自的
 * 触发条件——这里选择"新增一个并列函数"，是"两者选一、哪个改动更小选哪个"里改动更小的一条
 * （不用改 `pickTraitFallbackLine` 已验证过的签名/调用点）。
 *
 * @param characterId 角色 id
 * @param callSeed 每次调用的额外种子片段（同 pickTraitFallbackLine 用法），保证确定性
 *   （WX-MOOD-AC-002b 的"同输入同输出"隐含要求，镜像 WX-TRAIT-AC-002c）。
 */
export function pickLowMoodFallbackLine(characterId: string, callSeed: string): string {
  const idx = fnv1aInt(`${characterId}|low_mood|${callSeed}`) % lowMoodFallbackLines.length;
  return lowMoodFallbackLines[idx];
}
