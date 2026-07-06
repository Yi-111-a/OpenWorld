// orchestrator/src/faction-library.mjs
// WX-STORY-REQ-001 — 势力划分 + 主线任务大纲的确定性库（镜像
// generators/economy/src/occupations.mjs 的"固定库 + 哈希/关键词确定性选取，零 LLM"模式）。
// 纯函数：不使用 Math.random()/Date.now()/任何挂钟或随机源，只依赖输入参数。

/**
 * @typedef {{ id:string, name:string, stance:string, description:string }} Faction
 * @typedef {{ title:string, description:string, type:"fetch"|"deliver"|"talk" }} QuestChainStageTemplate
 * @typedef {{ id:string, title:string, description:string, type:"fetch"|"deliver"|"talk",
 *   giverId:string, itemName?:string, targetId?:string }} QuestChainStage
 */

// 纯函数 FNV-1a 哈希（不依赖挂钟/随机），保证同输入 → 同输出。
// 镜像 generators/worldgen/design.mjs 的 buildFakeWorldDesign 同款种子化手法。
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

/** 固定 2~3 个势力，zh/en 双语文案。纯数据。 */
export function DEFAULT_FACTIONS(contentLanguage) {
  const zh = contentLanguage !== "en";
  if (zh) {
    return [
      {
        id: "faction_authority",
        name: "官府",
        stance: "维护秩序、执法治理",
        description: "代表本地官方权力，负责治安、税赋与公共事务的势力。",
      },
      {
        id: "faction_underworld",
        name: "江湖帮派",
        stance: "自成一体、互利互助",
        description: "游离于官方体系之外，靠人情与义气维系的江湖势力。",
      },
      {
        id: "faction_merchants",
        name: "行商会",
        stance: "逐利务实、广结善缘",
        description: "由商贾、工匠结成的行业互助组织，讲求实惠与人脉。",
      },
    ];
  }
  return [
    {
      id: "faction_authority",
      name: "the authorities",
      stance: "uphold order and enforce the law",
      description: "The local official power responsible for security, taxation, and public affairs.",
    },
    {
      id: "faction_underworld",
      name: "the underworld",
      stance: "self-reliant and bound by mutual favors",
      description: "A network operating outside official channels, held together by loyalty and favors.",
    },
    {
      id: "faction_merchants",
      name: "the merchants' guild",
      stance: "pragmatic and profit-minded",
      description: "A mutual-aid association of traders and craftspeople who value connections and practicality.",
    },
  ];
}

/** 固定 3~5 段主线骨架（标题/描述模板 + type），纯数据，不含具体 giverId。 */
export function DEFAULT_QUEST_CHAIN_TEMPLATE(contentLanguage) {
  const zh = contentLanguage !== "en";
  if (zh) {
    return [
      {
        title: "初次委托",
        description: "有人托付了一件小事，似乎意有所指。",
        type: "talk",
      },
      {
        title: "寻回失物",
        description: "线索指向一件遗失的物件，需要找回。",
        type: "fetch",
      },
      {
        title: "转交音信",
        description: "找回之物需送到另一人手中，事关信任。",
        type: "deliver",
      },
      {
        title: "查明真相",
        description: "种种迹象背后另有隐情，需要当面问清。",
        type: "talk",
      },
    ];
  }
  return [
    {
      title: "The First Favor",
      description: "Someone asks for a small favor that seems to hint at something larger.",
      type: "talk",
    },
    {
      title: "Recovering the Lost Item",
      description: "A clue points to a lost item that must be recovered.",
      type: "fetch",
    },
    {
      title: "Passing Word Along",
      description: "The recovered item must be delivered to someone else — a matter of trust.",
      type: "deliver",
    },
    {
      title: "Uncovering the Truth",
      description: "Something deeper lies behind these events and must be confronted directly.",
      type: "talk",
    },
  ];
}

/**
 * 纯函数：确定性地从 characters[] 里为每段骨架选 giver/target，实例化出完整
 * mainQuestChain。同输入必产同输出。
 * @param {QuestChainStageTemplate[]} template
 * @param {Array<{id:string}>} characters
 * @param {string} worldNameSeed
 * @returns {QuestChainStage[]}
 */
export function instantiateQuestChain(template, characters, worldNameSeed) {
  const stages = Array.isArray(template) ? template : [];
  const chars = Array.isArray(characters) ? characters.filter((c) => c && typeof c.id === "string") : [];

  if (chars.length === 0) {
    return [];
  }

  return stages.map((stage, index) => {
    const seed = `${worldNameSeed}|quest_chain|${index}`;
    const giverIndex = fnv1aInt(`${seed}|giver`) % chars.length;
    const giverId = chars[giverIndex].id;

    let targetId;
    if (chars.length > 1 && (stage.type === "deliver" || stage.type === "talk")) {
      const offset = 1 + (fnv1aInt(`${seed}|target`) % (chars.length - 1));
      const targetIndex = (giverIndex + offset) % chars.length;
      targetId = chars[targetIndex].id;
    }

    const result = {
      id: `quest_chain_stage_${index + 1}`,
      title: stage.title,
      description: stage.description,
      type: stage.type,
      giverId,
    };

    if (stage.type === "fetch" || stage.type === "deliver") {
      result.itemName = stage.itemName || (stage.type === "fetch" ? "遗失之物" : "书信");
    }
    if (targetId) {
      result.targetId = targetId;
    }

    return result;
  });
}

/**
 * 纯函数：确定性地把每个角色分到一个势力 id。同输入必产同输出。
 * @param {Faction[]} factions
 * @param {Array<{id:string}>} characters
 * @param {string} worldNameSeed
 * @returns {Record<string,string>}
 */
export function assignFactions(factions, characters, worldNameSeed) {
  const facs = Array.isArray(factions) ? factions.filter((f) => f && typeof f.id === "string") : [];
  const chars = Array.isArray(characters) ? characters.filter((c) => c && typeof c.id === "string") : [];

  const assignment = {};
  if (facs.length === 0) return assignment;

  for (const char of chars) {
    const seed = `${worldNameSeed}|faction_assign|${char.id}`;
    const factionIndex = fnv1aInt(seed) % facs.length;
    assignment[char.id] = facs[factionIndex].id;
  }

  return assignment;
}
