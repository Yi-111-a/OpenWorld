// orchestrator/src/trait-library.mjs
// WX-TRAIT-REQ-001 — 性格特质(Trait) 确定性库，造世界期(mjs 管线)镜像。
//
// 与 server/src/core/trait-library.ts 逐字段同构（同一份 TRAIT_LIBRARY 数据 + 同一套
// fnv1aHex/traitsFor 算法），故意不合并成共享模块——orchestrator（纯 node、无 TS 编译步骤）
// 与 server（TypeScript 运行时）分属两个包，跨包直接 import .ts 在当前构建方式下不可行
// （镜像 generators/worldgen/narrative.mjs 对 remapPersonalGoal/buildQuestsConfig 的同款
// 决策注释）。任何一侧的 TRAIT_LIBRARY/traitsFor 逻辑变化都需要同步改这两份文件，
// 已在 test/trait-library.test.ts 与本文件各自的调用点测试中覆盖。
//
// 纯函数：不使用 Math.random()/Date.now()/任何挂钟或随机源，只依赖输入参数。

/** @typedef {{ id:string, name:string, description:string, moodThresholdModifier:number, dialogueToneHint:string, match:string[] }} Trait */

/** 固定 12 个 trait，zh/en 双语文案。纯数据。与 server 侧逐字段一致。 */
export const TRAIT_LIBRARY = [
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

/** 纯函数 FNV-1a 哈希（不依赖挂钟/随机），保证同输入 → 同输出。与 faction-library.mjs 同款。 */
export function fnv1aHex(str) {
  let h = 0x811c9dc5;
  const s = String(str ?? "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function fnv1aInt(str) {
  return parseInt(fnv1aHex(str), 16);
}

const MAX_TRAITS = 3;
const FALLBACK_MIN_TRAITS = 1;
const FALLBACK_MAX_TRAITS = 2;

function pickDeterministic(pool, n, seed) {
  const withHash = pool.map((item, index) => ({
    item,
    hash: fnv1aInt(`${seed}|${index}`),
  }));
  withHash.sort((a, b) => a.hash - b.hash);
  return withHash.slice(0, Math.min(n, pool.length)).map((w) => w.item);
}

/**
 * 纯函数：为角色确定性分配 1-3 个 trait id。逐算法与 server/src/core/trait-library.ts#traitsFor
 * 一致（关键词匹配 → 超上限用哈希裁剪到 3 个 → 命中为 0 时哈希兜底 1-2 个）。
 * @param {string} personality
 * @param {string} motivation
 * @param {string} seed
 * @returns {string[]}
 */
export function traitsFor(personality, motivation, seed) {
  const haystack = `${personality ?? ""} ${motivation ?? ""}`.toLowerCase();

  const matched = TRAIT_LIBRARY.filter((trait) =>
    trait.match.some((kw) => haystack.includes(kw.toLowerCase())),
  );

  if (matched.length > 0) {
    if (matched.length <= MAX_TRAITS) {
      return matched.map((t) => t.id);
    }
    return pickDeterministic(matched, MAX_TRAITS, `${seed}|trait_match`).map((t) => t.id);
  }

  const count =
    FALLBACK_MIN_TRAITS +
    (fnv1aInt(`${seed}|trait_fallback_count`) % (FALLBACK_MAX_TRAITS - FALLBACK_MIN_TRAITS + 1));
  return pickDeterministic(TRAIT_LIBRARY, count, `${seed}|trait_fallback`).map((t) => t.id);
}
