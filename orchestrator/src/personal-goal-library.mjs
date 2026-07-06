// orchestrator/src/personal-goal-library.mjs
// WX-STORY-REQ-004 — 每个角色的个人目标（结构化）确定性库（镜像 faction-library.mjs 的
// "固定库 + 哈希确定性选取，零 LLM"模式）。
// 纯函数：不使用 Math.random()/Date.now()/任何挂钟或随机源，只依赖输入参数。

import { fnv1aHex } from "./faction-library.mjs";

/**
 * @typedef {{ textTemplate:string, type:"fetch"|"deliver"|"talk" }} GoalTemplate
 * @typedef {{ text:string, type:"fetch"|"deliver"|"talk", itemName?:string, targetId?:string }} PersonalGoal
 */

function fnv1aInt(str) {
  return parseInt(fnv1aHex(str), 16);
}

/** 固定若干条个人目标模板骨架（文案模板 + type），zh/en 双语。纯数据。 */
export function DEFAULT_GOAL_TEMPLATES(contentLanguage) {
  const zh = contentLanguage !== "en";
  if (zh) {
    return [
      { textTemplate: "想攒钱开一家分店", type: "fetch" },
      { textTemplate: "想给远方的老友捎个平安信", type: "talk" },
      { textTemplate: "想帮闺女攒够嫁妆", type: "fetch" },
      { textTemplate: "欠了一笔人情，想找机会还清", type: "talk" },
      { textTemplate: "丢了一件贴身之物，念念不忘想找回来", type: "fetch" },
      { textTemplate: "想把一件东西托人转交给挂念的人", type: "deliver" },
      { textTemplate: "想多打听打听最近的传言，心里存着疑虑", type: "talk" },
      { textTemplate: "答应过要把一样东西送到对方手上，一直记挂着", type: "deliver" },
    ];
  }
  return [
    { textTemplate: "wants to save up to open a second shop", type: "fetch" },
    { textTemplate: "wants to send word to an old friend far away", type: "talk" },
    { textTemplate: "wants to save enough for a daughter's dowry", type: "fetch" },
    { textTemplate: "owes someone a favor and wants to repay it", type: "talk" },
    { textTemplate: "lost a cherished belonging and can't stop thinking about finding it", type: "fetch" },
    { textTemplate: "wants to have something delivered to someone dear", type: "deliver" },
    { textTemplate: "keeps hearing rumors lately and wants to get to the bottom of them", type: "talk" },
    { textTemplate: "promised to hand something over to someone and hasn't forgotten it", type: "deliver" },
  ];
}

/** 固定小物件库，纯数据，供 fetch/deliver 类目标确定性取词。 */
export function DEFAULT_ITEM_NAMES(contentLanguage) {
  const zh = contentLanguage !== "en";
  if (zh) {
    return ["玉佩", "书信", "怀表", "银两", "药材", "字画", "香囊"];
  }
  return ["jade pendant", "letter", "pocket watch", "silver coins", "herbs", "painting", "sachet"];
}

/**
 * 纯函数：按 fnv1aHex(worldNameSeed + character.id) 确定性挑一条目标模板骨架，实例化出完整
 * personalGoal。type 需要 targetId 时从 allCharacters（排除自身）确定性选取；若无其他角色可选
 * （单角色世界），优雅回退为 type:'fetch' 模板（不依赖他人），绝不产出悬空引用。
 * 同输入两次调用逐字段一致。
 * @param {{id:string}} character
 * @param {Array<{id:string}>} allCharacters
 * @param {string} worldNameSeed
 * @param {string} [contentLanguage]
 * @returns {PersonalGoal}
 */
export function instantiatePersonalGoal(character, allCharacters, worldNameSeed, contentLanguage) {
  const charId = character?.id;
  const others = (Array.isArray(allCharacters) ? allCharacters : []).filter(
    (c) => c && typeof c.id === "string" && c.id !== charId,
  );

  const templates = DEFAULT_GOAL_TEMPLATES(contentLanguage);
  const fetchOnlyTemplates = templates.filter((t) => t.type === "fetch");
  const itemNames = DEFAULT_ITEM_NAMES(contentLanguage);

  const seedBase = `${worldNameSeed}|${charId}`;
  const templateIndex = fnv1aInt(`${seedBase}|goal_template`) % templates.length;
  let template = templates[templateIndex];

  // AC-004a：type 需要 targetId 但无其他角色可选（单角色世界）→ 回退到 fetch 模板。
  const needsTarget = template.type === "deliver" || template.type === "talk";
  if (needsTarget && others.length === 0) {
    const fallbackIndex = fnv1aInt(`${seedBase}|goal_template_fallback`) % fetchOnlyTemplates.length;
    template = fetchOnlyTemplates[fallbackIndex];
  }

  const goal = {
    text: template.textTemplate,
    type: template.type,
  };

  if (template.type === "fetch" || template.type === "deliver") {
    const itemIndex = fnv1aInt(`${seedBase}|goal_item`) % itemNames.length;
    goal.itemName = itemNames[itemIndex];
  }

  if ((template.type === "deliver" || template.type === "talk") && others.length > 0) {
    const targetIndex = fnv1aInt(`${seedBase}|goal_target`) % others.length;
    goal.targetId = others[targetIndex].id;
  }

  return goal;
}
