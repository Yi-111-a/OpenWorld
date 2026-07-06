// generators/worldgen/narrative.mjs
// WX-GEN-REQ-020 — 把叙事层（势力/世界简介/主线任务大纲/个人目标）接入链路 C 网格世界管线。
//
// 设计：不改 design.mjs / build-world.mjs（见 spec/030 §0"不改"清单 + 本 spec §0 决策记录）。
// 完全作为 runBuild() 之后的一个后处理步骤：
//   1) 用 build-world.mjs 写盘前就已经确定、且完全独立于 build-world.mjs 内部 characterId()
//      方案的"设计期" world-design.json.characters[]（按 name 索引，因为链路 C 的
//      design.mjs 产出的角色对象没有 id 字段，只有 name——见 create-grid-world.mjs 头部注释
//      与 build-world.mjs#assignCharacters 的既定事实），喂给
//      orchestrator/src/world-design-utils.mjs 的 normalizeWorldDesign()——完全复用其对
//      factions/worldBlurb/mainQuestChain/personalGoal 的确定性兜底/校验逻辑，不重新实现。
//      normalizeWorldDesign 内部会给每个角色分配一个"设计期占位 id"（`char_${index+1}`，
//      因为原始 characters[] 没有 id 字段，见 world-design-utils.mjs 对 char.id 的兜底）。
//      这个占位 id 与 build-world.mjs#characterId() 产出的最终 id（`npc_<slug>`/`npc_<n>`）
//      是两套完全独立的 id 空间——必须重映射，否则复现 spec/029 已修复过的悬空引用 bug 类。
//   2) runBuild() 完成后，从磁盘读回它已经写好的 characters-index.json（`[{id,name,mapId}]`，
//      顺序与 world-design.characters 一致，见 build-world.mjs#assignCharacters 的 forEach）。
//      按"设计期数组下标"对齐（两者都遍历同一个 world-design.characters 数组、顺序不变）
//      构建 `designPlaceholderId -> finalId` 映射，重映射 mainQuestChain 的 giverId/targetId
//      与每个角色 personalGoal 的 targetId。
//   3) 写 config/quests.json（quest-seed.ts/config-loader.ts 期望的 `{mainQuestChain: QuestDraft[]}`
//      形状，字段与 config-generator.mjs#writeQuestsConfig 完全一致：id 确定性拼出、
//      rewardGold 固定公式、prerequisiteQuestId 单向链）。
//   4) 给每个 config/characters/<id>.json 追加 `faction`/`personalGoal` 字段（不改其余字段）。
//   5) 给 config/world.json 追加 `metadata.factions` + `metadata.worldBlurb`（镜像
//      config-generator.mjs 把这两个字段放在 `metadata` 下的既定位置）。
//
// 红线：LLM 输出永不直接改权威状态——本文件产出的仍然只是 output/worlds/<worldId>/ bundle
// 里的静态 JSON 文件，服务端加载时照常经 config-loader.ts 的既有校验/归一化路径。
// 纯离线路径：normalizeWorldDesign 全程零 LLM 调用（确定性哈希兜底），本文件本身不发网络请求。

import { readFileSync, writeFileSync, existsSync } from "fs";
import { join } from "path";
import { normalizeWorldDesign } from "../../orchestrator/src/world-design-utils.mjs";
import { traitsFor } from "../../orchestrator/src/trait-library.mjs";

function readJSON(path) {
  return JSON.parse(readFileSync(path, "utf-8"));
}

function slugify(value) {
  return String(value || "world")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, "_")
    .replace(/^_+|_+$/g, "") || "world";
}

/**
 * 把 normalizeWorldDesign 产出的 mainQuestChain（引用设计期占位 id）落成
 * quest-seed.ts 期望的 QuestDraft[] 形状，giverId/targetId 经 designIdToFinalId 重映射。
 * 映射不到（理论上不会发生，见 config-generator.mjs 同款函数的注释）→ 整段丢弃，不写悬空引用。
 * 与 config-generator.mjs#writeQuestsConfig 逐字段同构，故意不合并成共享模块——
 * 该函数在 orchestrator 侧非导出、且本 spec 明确"不改 config-generator.mjs"，
 * 复制一份轻量镜像比新增跨包依赖更安全。
 */
export function buildQuestsConfig(mainQuestChain, worldName, designIdToFinalId) {
  const rawChain = Array.isArray(mainQuestChain) ? mainQuestChain : [];
  const worldNameSlug = slugify(worldName || "world");

  const remapped = [];
  for (const stage of rawChain) {
    const giverId = designIdToFinalId.get(stage.giverId);
    if (!giverId) continue;
    const targetId = stage.targetId != null ? designIdToFinalId.get(stage.targetId) : undefined;
    if (stage.targetId != null && !targetId) continue;
    remapped.push({ ...stage, giverId, targetId });
  }

  let previousId = null;
  const chain = remapped.map((stage, index) => {
    const id = `mainquest_${worldNameSlug}_${index}`;
    const draft = {
      id,
      giverId: stage.giverId,
      type: stage.type,
      title: stage.title,
      description: stage.description,
      rewardGold: Math.min(20 + index * 10, 100),
      prerequisiteQuestId: previousId,
    };
    if (stage.itemName) draft.itemName = stage.itemName;
    if (stage.targetId) draft.targetId = stage.targetId;
    previousId = id;
    return draft;
  });

  return { mainQuestChain: chain };
}

/**
 * 重映射单个角色 personalGoal 的 targetId（fetch 类无 targetId，原样返回）。
 * 映射不到（理论上不会发生）→ 丢弃 targetId 字段（保留其余字段，不整体丢弃这条个人目标——
 * 一个残缺的 talk/deliver 目标好过没有目标；与 mainQuestChain 段落"宁可整段丢弃"的策略不同，
 * 因为 personalGoal 不是链式结构，没有"打断后续链接"的风险）。
 */
export function remapPersonalGoal(personalGoal, designIdToFinalId) {
  if (!personalGoal || typeof personalGoal !== "object") return personalGoal;
  if (personalGoal.targetId == null) return personalGoal;
  const finalTargetId = designIdToFinalId.get(personalGoal.targetId);
  if (!finalTargetId) {
    const { targetId, ...rest } = personalGoal;
    return rest;
  }
  return { ...personalGoal, targetId: finalTargetId };
}

/**
 * 主入口：在 runBuild() 完成后调用。读 runDir/world-design.json + built.worldDir 下已写好的
 * characters-index.json，产出/追加叙事层文件。纯 IO 副作用函数，返回一份小结供 CLI 打印。
 *
 * @param {object} args
 * @param {string} args.runDir     链路 C 设计期产物目录（含 world-design.json）
 * @param {string} args.worldDir   runBuild() 返回的最终 bundle 目录（含 config/）
 * @returns {{factionCount:number, mainQuestChainLength:number, personalGoalCount:number, worldBlurb:string}}
 */
export function applyNarrativeLayer({ runDir, worldDir }) {
  const worldDesignPath = join(runDir, "world-design.json");
  if (!existsSync(worldDesignPath)) {
    throw new Error(`[worldgen/narrative] 缺少 world-design.json: ${worldDesignPath}`);
  }
  const rawWorldDesign = readJSON(worldDesignPath);

  // Step 1: 确定性规整/兜底出 factions/worldBlurb/mainQuestChain/personalGoal
  // （均引用 normalizeWorldDesign 分配的设计期占位 id `char_${index+1}`）。
  const normalized = normalizeWorldDesign(rawWorldDesign);

  // Step 2: 读回 build-world.mjs 已写好的 characters-index.json，按数组下标对齐构建映射。
  // 两者遍历的是同一个 world-design.characters 数组（normalizeWorldDesign 不改变角色顺序/数量，
  // 只在没有 name 的位置上过滤——链路 C 的 buildFakeWorldDesign/真实 LLM 产出的角色恒有 name），
  // 故下标对齐是安全的；同时也用 name 做二次校验/兜底，防止未来任一侧实现变化打破下标假设。
  const indexPath = join(worldDir, "config", "characters", "characters-index.json");
  if (!existsSync(indexPath)) {
    throw new Error(`[worldgen/narrative] 缺少 characters-index.json: ${indexPath}（应由 runBuild 产出）`);
  }
  const charactersIndex = readJSON(indexPath);

  const designIdToFinalId = new Map();
  const byNameFinal = new Map();
  for (const entry of charactersIndex) {
    if (entry && typeof entry.name === "string") byNameFinal.set(entry.name, entry.id);
  }
  normalized.characters.forEach((charDesign, i) => {
    // 优先按下标对齐（两侧顺序一致时最可靠），下标越界或名字对不上时按 name 兜底。
    const byIndex = charactersIndex[i];
    let finalId;
    if (byIndex && byIndex.name === charDesign.name) {
      finalId = byIndex.id;
    } else if (typeof charDesign.name === "string" && byNameFinal.has(charDesign.name)) {
      finalId = byNameFinal.get(charDesign.name);
    }
    if (finalId) designIdToFinalId.set(charDesign.id, finalId);
  });

  // Step 3: 写 config/quests.json（quest-seed.ts / config-loader.ts#loadMainQuestChain 期望的形状）。
  const questsConfig = buildQuestsConfig(normalized.mainQuestChain, normalized.worldName, designIdToFinalId);
  writeFileSync(join(worldDir, "config", "quests.json"), JSON.stringify(questsConfig, null, 2));

  // Step 4: 给每个角色 profile JSON 追加 faction/personalGoal/traits 字段。
  let personalGoalCount = 0;
  for (const charDesign of normalized.characters) {
    const finalId = designIdToFinalId.get(charDesign.id);
    if (!finalId) continue;
    const profilePath = join(worldDir, "config", "characters", `${finalId}.json`);
    if (!existsSync(profilePath)) continue;
    const profile = readJSON(profilePath);

    const assignedFaction = normalized.factionAssignment?.[charDesign.id];
    if (assignedFaction) profile.faction = assignedFaction;

    if (charDesign.personalGoal) {
      profile.personalGoal = remapPersonalGoal(charDesign.personalGoal, designIdToFinalId);
      personalGoalCount++;
    }

    // WX-TRAIT-REQ-001 — 性格特质：若角色 profile 本就没有 traits 字段，确定性派生写入
    // （镜像 orchestrator/src/config-generator.mjs 同款调用，种子拼法一致：worldName|设计期占位id，
    // 保证同一 world-design.json 重新跑本管线时 trait 分配逐字节稳定）。
    if (!Array.isArray(profile.traits)) {
      profile.traits = traitsFor(
        charDesign.personality,
        charDesign.motivation,
        `${normalized.worldName}|${charDesign.id}`,
      );
    }

    writeFileSync(profilePath, JSON.stringify(profile, null, 1));
  }

  // Step 5: 给 config/world.json 追加 metadata.factions + metadata.worldBlurb
  // （镜像 orchestrator/src/config-generator.mjs 把这两个字段放在 worldConfig.metadata 下的既定位置）。
  const worldJsonPath = join(worldDir, "config", "world.json");
  const worldJson = readJSON(worldJsonPath);
  worldJson.metadata = worldJson.metadata || {};
  worldJson.metadata.factions = normalized.factions;
  worldJson.metadata.worldBlurb = normalized.worldBlurb;
  writeFileSync(worldJsonPath, JSON.stringify(worldJson, null, 1));

  return {
    factionCount: normalized.factions.length,
    mainQuestChainLength: questsConfig.mainQuestChain.length,
    personalGoalCount,
    worldBlurb: normalized.worldBlurb,
  };
}
