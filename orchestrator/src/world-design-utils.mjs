import {
  DEFAULT_FACTIONS,
  DEFAULT_QUEST_CHAIN_TEMPLATE,
  instantiateQuestChain,
  assignFactions,
} from "./faction-library.mjs";
import { instantiatePersonalGoal } from "./personal-goal-library.mjs";

function clampDuration(value, fallback = 2) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.max(1, Math.round(parsed));
}

function normalizeEffects(effects = [], fallbackNeed = "curiosity", fallbackDelta = 5) {
  if (!Array.isArray(effects) || effects.length === 0) {
    return [
      {
        type: "character_need",
        target: fallbackNeed,
        value: fallbackDelta,
      },
    ];
  }

  return effects.map((effect) => ({
    type: effect?.type || "character_need",
    target:
      effect?.target ||
      effect?.need ||
      effect?.key ||
      fallbackNeed,
    value:
      effect?.value !== undefined
        ? effect.value
        : effect?.delta !== undefined
          ? effect.delta
          : fallbackDelta,
  }));
}

function normalizeInteraction(interaction, fallbackId, fallbackName) {
  const id = interaction?.id || fallbackId;
  const result = {
    id,
    name: interaction?.name || fallbackName || id,
    description: interaction?.description || "",
    availableWhenState:
      Array.isArray(interaction?.availableWhenState) && interaction.availableWhenState.length > 0
        ? interaction.availableWhenState
        : ["available"],
    duration: clampDuration(interaction?.duration, 2),
    effects: normalizeEffects(interaction?.effects),
    repeatable: interaction?.repeatable ?? true,
  };
  if (interaction?.requiresAnchor === true) {
    result.requiresAnchor = true;
  }
  return result;
}

function inferRegionType(region) {
  if (region?.type === "building" || region?.type === "outdoor") {
    return region.type;
  }

  const haystack = `${region?.id || ""} ${region?.name || ""} ${region?.description || ""}`.toLowerCase();
  const outdoorKeywords = [
    "garden",
    "farm",
    "field",
    "plaza",
    "street",
    "market",
    "bridge",
    "pier",
    "dock",
    "yard",
    "river",
    "path",
    "road",
    "square",
    "广场",
    "街",
    "桥",
    "码头",
    "农田",
    "花园",
    "庭院",
    "摊",
  ];
  return outdoorKeywords.some((keyword) => haystack.includes(keyword))
    ? "outdoor"
    : "building";
}

function normalizeRegion(region, index) {
  const type = inferRegionType(region);
  const id = region?.id || `region_${index + 1}`;
  const name = region?.name || id;
  const enterable = region?.enterable ?? type === "building";
  const interactions = Array.isArray(region?.interactions)
    ? region.interactions.map((interaction, interactionIndex) =>
        normalizeInteraction(interaction, `${id}_action_${interactionIndex + 1}`, interaction?.name || `${name}行动`),
      )
    : [];

  return {
    id,
    name,
    description: region?.description || "",
    type,
    enterable,
    shapeConstraint:
      region?.shapeConstraint ||
      (enterable ? "rectangular" : "flexible"),
    placementHint: region?.placementHint || "",
    visualDescription: region?.visualDescription || "",
    expectedObjects: Array.isArray(region?.expectedObjects) ? region.expectedObjects : [],
    interactions,
  };
}

function normalizeWorldAction(action, index) {
  const fallbackId = action?.id || `world_action_${index + 1}`;
  return {
    ...normalizeInteraction(action, fallbackId, action?.name || fallbackId),
    description: action?.description || "",
  };
}

function deriveLocationsFromRegions(regions) {
  return regions.map((region) => ({
    id: region.id,
    name: region.name,
    description: region.description,
    expectedObjects: region.expectedObjects || [],
    interactions: region.interactions || [],
  }));
}

function deriveMapPlan(mapPlan, regions) {
  const enterableCount = regions.filter((region) => region.enterable).length;
  const scenicCount = regions.filter((region) => !region.enterable && region.type === "building").length;

  let buildingMode = mapPlan?.buildingMode;
  if (!buildingMode) {
    if (regions.length === 0 || scenicCount > enterableCount) {
      buildingMode = "mostly_scenic";
    } else if (enterableCount > 0) {
      buildingMode = "mostly_enterable";
    } else {
      buildingMode = "mostly_scenic";
    }
  }

  return {
    buildingMode,
    compositionNotes: mapPlan?.compositionNotes || "",
    worldFunctionSummary: mapPlan?.worldFunctionSummary || "",
    regionDesignNotes: mapPlan?.regionDesignNotes || "",
  };
}

function normalizeInteractiveElement(element, index) {
  const id = element?.id || `element_${index + 1}`;
  const name = element?.name || id;
  const interactions = Array.isArray(element?.interactions)
    ? element.interactions.map((interaction, interactionIndex) =>
        normalizeInteraction(interaction, `${id}_action_${interactionIndex + 1}`, interaction?.name || `${name}互动`),
      )
    : [];

  return {
    id,
    name,
    description: element?.description || "",
    visualDescription: element?.visualDescription || "",
    placementHint: element?.placementHint || "",
    interactions,
  };
}

function normalizeWorldSocialContext(value, fallback = "") {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed || fallback;
}

function normalizeCharacterAnchor(anchor) {
  if (!anchor || typeof anchor !== "object") return undefined;
  const type = anchor.type;
  const targetId = anchor.targetId;
  if ((type === "region" || type === "element") && typeof targetId === "string" && targetId.length > 0) {
    return { type, targetId };
  }
  return undefined;
}

function parseTimeToMinutes(timeStr) {
  if (typeof timeStr !== "string") return 0;
  const [h, m] = timeStr.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

function normalizeTimeConfig(rawTimeConfig, sceneType) {
  const tc = rawTimeConfig && typeof rawTimeConfig === "object" ? rawTimeConfig : {};
  const startTime = typeof tc.startTime === "string" && tc.startTime ? tc.startTime : "08:00";
  const displayFormat =
    tc.displayFormat === "ancient_chinese" || tc.displayFormat === "fantasy"
      ? tc.displayFormat
      : "modern";

  const TICK_DURATION = 15;
  let maxTicks = null;

  if (sceneType === "open") {
    if (typeof tc.endTime === "string" && tc.endTime) {
      const startMin = parseTimeToMinutes(startTime);
      const endMin = parseTimeToMinutes(tc.endTime);
      const diff = (endMin - startMin + 24 * 60) % (24 * 60);
      const windowMinutes = diff === 0 ? 24 * 60 : diff;
      maxTicks = Math.max(1, Math.round(windowMinutes / TICK_DURATION));
    } else if (typeof tc.maxTicks === "number" && Number.isFinite(tc.maxTicks)) {
      maxTicks = Math.max(1, Math.floor(tc.maxTicks));
    } else {
      maxTicks = Math.round((12 * 60) / TICK_DURATION);
    }
  }

  return { startTime, tickDurationMinutes: TICK_DURATION, maxTicks, displayFormat };
}

function normalizeMultiDayConfig(rawInput, sceneType, startTime) {
  const md = rawInput && typeof rawInput === "object" ? rawInput : {};
  const enabled = sceneType === "open";
  const endOfDayText = typeof md.endOfDayText === "string" ? md.endOfDayText : "";
  const newDayText = typeof md.newDayText === "string" ? md.newDayText : (typeof md.dayTransitionText === "string" ? md.dayTransitionText : "");
  const nextDayStartTime = sceneType === "open" ? startTime : "00:00";

  return { enabled, endOfDayText, newDayText, nextDayStartTime };
}

// ---------- WX-STORY-REQ-001 — 势力划分 + 世界简介 + 主线任务大纲 ----------

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

/** 校验一个 raw faction 对象是否是合法的 `{id,name,stance,description}`（全字符串、非空）。 */
function isValidRawFaction(faction) {
  return (
    faction &&
    typeof faction === "object" &&
    isNonEmptyString(faction.id) &&
    isNonEmptyString(faction.name) &&
    isNonEmptyString(faction.stance) &&
    isNonEmptyString(faction.description)
  );
}

/**
 * 规整/兜底 `factions` 字段：LLM 给出的合法数组（2~3 项，字段齐全非空）原样（轻量 trim）保留，
 * 否则整体回退确定性库 `DEFAULT_FACTIONS`。
 */
function normalizeFactions(rawFactions, contentLanguage, defaultFactionsFn) {
  if (
    Array.isArray(rawFactions) &&
    rawFactions.length >= 2 &&
    rawFactions.length <= 3 &&
    rawFactions.every(isValidRawFaction)
  ) {
    return rawFactions.map((faction) => ({
      id: faction.id.trim(),
      name: faction.name.trim(),
      stance: faction.stance.trim(),
      description: faction.description.trim(),
    }));
  }
  return defaultFactionsFn(contentLanguage);
}

/** 规整/兜底 `worldBlurb`：非空字符串原样保留，否则派生自 worldDescription/worldName 的短句。 */
function normalizeWorldBlurb(rawWorldBlurb, worldDescription, worldName, contentLanguage) {
  if (isNonEmptyString(rawWorldBlurb)) {
    return rawWorldBlurb.trim();
  }
  const zh = contentLanguage !== "en";
  const desc = isNonEmptyString(worldDescription) ? worldDescription.trim() : "";
  const name = isNonEmptyString(worldName) ? worldName.trim() : (zh ? "这个世界" : "this world");
  if (desc) {
    return zh ? `${name}：${desc}` : `${name}: ${desc}`;
  }
  return zh
    ? `在${name}里，你可以自由探索、结识形形色色的人物、卷入他们的恩怨与故事。`
    : `In ${name}, you can freely explore, meet a cast of characters, and get drawn into their stories.`;
}

/** 校验单条 raw quest chain stage：type 合法 + giverId/targetId（若存在）均指向真实角色 id。 */
function isValidRawQuestStage(stage, validCharacterIds) {
  if (!stage || typeof stage !== "object") return false;
  if (!["fetch", "deliver", "talk"].includes(stage.type)) return false;
  if (!isNonEmptyString(stage.giverId) || !validCharacterIds.has(stage.giverId)) return false;
  if (stage.targetId !== undefined && stage.targetId !== null) {
    if (!isNonEmptyString(stage.targetId) || !validCharacterIds.has(stage.targetId)) return false;
  }
  if (!isNonEmptyString(stage.title) || !isNonEmptyString(stage.description)) return false;
  return true;
}

/**
 * 规整/兜底 `mainQuestChain`：LLM 给出的合法数组（3~5 段，giverId/targetId 均是
 * 已规整 characters[] 里的真实 id，type 合法）经轻量规整后保留，否则整体回退到
 * `instantiateQuestChain(DEFAULT_QUEST_CHAIN_TEMPLATE(...), characters, worldNameSeed)`。
 */
function normalizeMainQuestChain(
  rawChain,
  characters,
  worldNameSeed,
  contentLanguage,
  { defaultTemplateFn, instantiateFn },
) {
  const validCharacterIds = new Set((characters || []).map((c) => c?.id).filter(isNonEmptyString));

  if (
    Array.isArray(rawChain) &&
    rawChain.length >= 3 &&
    rawChain.length <= 5 &&
    rawChain.every((stage) => isValidRawQuestStage(stage, validCharacterIds))
  ) {
    return rawChain.map((stage, index) => {
      const result = {
        id: isNonEmptyString(stage.id) ? stage.id.trim() : `quest_chain_stage_${index + 1}`,
        title: stage.title.trim(),
        description: stage.description.trim(),
        type: stage.type,
        giverId: stage.giverId,
      };
      if (isNonEmptyString(stage.itemName)) result.itemName = stage.itemName.trim();
      if (isNonEmptyString(stage.targetId)) result.targetId = stage.targetId;
      return result;
    });
  }

  return instantiateFn(defaultTemplateFn(contentLanguage), characters, worldNameSeed);
}

// ---------- WX-STORY-REQ-004 — 每个角色的个人目标 ----------

/**
 * 校验一个 raw personalGoal 对象：type 合法 + itemName（fetch/deliver 需要）非空字符串 +
 * targetId（deliver/talk 需要）非空字符串且指向 validCharacterIds 里的真实角色 id。
 */
function isValidRawPersonalGoal(goal, validCharacterIds) {
  if (!goal || typeof goal !== "object") return false;
  if (!isNonEmptyString(goal.text)) return false;
  if (!["fetch", "deliver", "talk"].includes(goal.type)) return false;
  if ((goal.type === "fetch" || goal.type === "deliver") && !isNonEmptyString(goal.itemName)) {
    return false;
  }
  if (goal.type === "deliver" || goal.type === "talk") {
    if (!isNonEmptyString(goal.targetId) || !validCharacterIds.has(goal.targetId)) {
      return false;
    }
  }
  return true;
}

/**
 * 规整/兜底单个角色的 `personalGoal`：LLM 给出的合法对象（结构/引用校验通过）经轻量规整后保留，
 * 否则回退到 `instantiatePersonalGoal(character, allCharacters, worldNameSeed, contentLanguage)`。
 */
function normalizePersonalGoal(
  rawGoal,
  character,
  allCharacters,
  worldNameSeed,
  contentLanguage,
  { instantiateFn },
) {
  const validCharacterIds = new Set((allCharacters || []).map((c) => c?.id).filter(isNonEmptyString));

  if (isValidRawPersonalGoal(rawGoal, validCharacterIds)) {
    const result = {
      text: rawGoal.text.trim(),
      type: rawGoal.type,
    };
    if (isNonEmptyString(rawGoal.itemName)) result.itemName = rawGoal.itemName.trim();
    if (isNonEmptyString(rawGoal.targetId)) result.targetId = rawGoal.targetId;
    return result;
  }

  return instantiateFn(character, allCharacters, worldNameSeed, contentLanguage);
}

export function normalizeWorldDesign(rawDesign) {
  const rawRegions = Array.isArray(rawDesign?.regions)
    ? rawDesign.regions
    : Array.isArray(rawDesign?.locations)
      ? rawDesign.locations
      : [];
  const regions = rawRegions.map((region, index) => normalizeRegion(region, index));
  const worldActions = Array.isArray(rawDesign?.worldActions)
    ? rawDesign.worldActions.map((action, index) => normalizeWorldAction(action, index))
    : [];
  const interactiveElements = Array.isArray(rawDesign?.interactiveElements)
    ? rawDesign.interactiveElements.map((el, index) => normalizeInteractiveElement(el, index))
    : [];

  const characters = Array.isArray(rawDesign?.characters)
    ? rawDesign.characters.map((char, index) => ({
        ...char,
        // WX-STORY-REQ-001 — 确定性占位 id（同 config-generator.mjs 的 `char_${i+1}` 兜底
        // 约定一致，用于 factions/mainQuestChain 在 normalizeWorldDesign 这一纯函数阶段引用
        // 角色；config-generator.mjs 写盘时若有真实生成的角色 id（来自 characters.json）会
        // 覆盖这个占位 id，但离线/确定性路径下两者重合（均回退 `char_${i+1}`）。
        id: isNonEmptyString(char?.id) ? char.id.trim() : `char_${index + 1}`,
        anchor: normalizeCharacterAnchor(char?.anchor),
      }))
    : [];

  const locations = Array.isArray(rawDesign?.locations) && rawDesign.locations.length > 0
    ? rawDesign.locations.map((loc, index) => ({
        id: loc?.id || `location_${index + 1}`,
        name: loc?.name || loc?.id || `location_${index + 1}`,
        description: loc?.description || "",
        expectedObjects: Array.isArray(loc?.expectedObjects) ? loc.expectedObjects : [],
        interactions: Array.isArray(loc?.interactions)
          ? loc.interactions.map((interaction, interactionIndex) =>
              normalizeInteraction(
                interaction,
                `${loc?.id || `location_${index + 1}`}_action_${interactionIndex + 1}`,
                interaction?.name || "互动",
              ),
            )
          : [],
      }))
    : deriveLocationsFromRegions(regions);

  const sceneType = rawDesign?.sceneType === "open" ? "open" : "closed";
  const timeConfig = normalizeTimeConfig(rawDesign?.timeConfig, sceneType);
  const multiDay = normalizeMultiDayConfig(
    rawDesign?.sceneTransitionText || rawDesign?.multiDay,
    sceneType,
    timeConfig.startTime,
  );

  const contentLanguage = rawDesign?.contentLanguage;
  // worldNameSeed：优先用规整前的原始 worldName（若缺失则用固定占位），保证确定性种子稳定，
  // 不随规整逻辑变化而漂移。
  const worldNameSeed = isNonEmptyString(rawDesign?.worldName)
    ? rawDesign.worldName.trim()
    : "untitled_world";

  const factions = normalizeFactions(rawDesign?.factions, contentLanguage, DEFAULT_FACTIONS);
  const worldBlurb = normalizeWorldBlurb(
    rawDesign?.worldBlurb,
    rawDesign?.worldDescription,
    rawDesign?.worldName,
    contentLanguage,
  );
  const mainQuestChain = normalizeMainQuestChain(
    rawDesign?.mainQuestChain,
    characters,
    worldNameSeed,
    contentLanguage,
    { defaultTemplateFn: DEFAULT_QUEST_CHAIN_TEMPLATE, instantiateFn: instantiateQuestChain },
  );
  // factionAssignment：Record<characterId, factionId> — 由 assignFactions 确定性派生，
  // 供 config-generator.mjs 写入每个角色配置 JSON 的 `faction` 字段。
  const factionAssignment = assignFactions(factions, characters, worldNameSeed);

  // WX-STORY-REQ-004 — 每个角色的个人目标：LLM/离线原始 personalGoal 校验通过则保留，
  // 否则用 instantiatePersonalGoal 确定性兜底。附加到规整后的 characters[] 上。
  const charactersWithGoals = characters.map((char) => ({
    ...char,
    personalGoal: normalizePersonalGoal(
      char.personalGoal,
      char,
      characters,
      worldNameSeed,
      contentLanguage,
      { instantiateFn: instantiatePersonalGoal },
    ),
  }));

  return {
    ...rawDesign,
    sceneType,
    timeConfig,
    multiDay,
    worldSocialContext: normalizeWorldSocialContext(
      rawDesign?.worldSocialContext,
      typeof rawDesign?.worldDescription === "string" ? rawDesign.worldDescription.trim() : "",
    ),
    regions,
    interactiveElements,
    characters: charactersWithGoals,
    locations,
    worldActions,
    mapPlan: deriveMapPlan(rawDesign?.mapPlan, regions),
    factions,
    worldBlurb,
    mainQuestChain,
    factionAssignment,
  };
}
