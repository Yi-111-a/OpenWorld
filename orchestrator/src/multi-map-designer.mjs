// orchestrator/src/multi-map-designer.mjs
// WX-MAP-REQ-001 — 多图世界设计：一句话 → 多张联通的场景图 + 连接图（mapGraph）。
//
// 与单图 world-designer 并存（不改其行为）：本模块产出 { maps[], mapGraph }。
// 每张 map 内部沿用单图设计的全部规则（复用 normalizeWorldDesign 逐图规整）。
// 红线：LLM 只产「设计 + 哪两图相连（方向）」，绝不产门坐标；坐标由生成阶段确定性补。

import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { normalizeWorldDesign } from "./world-design-utils.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

// 与 llm-client 一致的离线判定（WX_OFFLINE=1 或缺 key）。
function isOfflineOrchestrator() {
  return process.env.WX_OFFLINE === "1" || !(process.env.ORCHESTRATOR_API_KEY || "");
}

/** 连通性：连接图按无向图处理，判断从起始图能否到达所有图。0/1 张图恒连通。 */
export function isMapGraphConnected(mapIds, edges, startId) {
  if (mapIds.length <= 1) return true;
  const adjacency = new Map(mapIds.map((id) => [id, []]));
  for (const edge of edges) {
    if (!adjacency.has(edge.fromMapId) || !adjacency.has(edge.toMapId)) continue;
    adjacency.get(edge.fromMapId).push(edge.toMapId);
    adjacency.get(edge.toMapId).push(edge.fromMapId);
  }
  const start = startId && adjacency.has(startId) ? startId : mapIds[0];
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const neighbor of adjacency.get(current) || []) {
      if (!seen.has(neighbor)) {
        seen.add(neighbor);
        queue.push(neighbor);
      }
    }
  }
  return seen.size === mapIds.length;
}

const VALID_SIDES = new Set(["north", "south", "east", "west"]);

function normalizeMapGraph(rawGraph, validIds) {
  if (!Array.isArray(rawGraph)) return [];
  const edges = [];
  for (const e of rawGraph) {
    if (!e || typeof e !== "object") continue;
    const { fromMapId, toMapId } = e;
    if (typeof fromMapId !== "string" || typeof toMapId !== "string") continue;
    if (fromMapId === toMapId) continue;
    if (!validIds.has(fromMapId) || !validIds.has(toMapId)) continue;
    const edge = { fromMapId, toMapId };
    if (VALID_SIDES.has(e.fromSide)) edge.fromSide = e.fromSide;
    if (VALID_SIDES.has(e.toSide)) edge.toSide = e.toSide;
    if (typeof e.name === "string") edge.name = e.name;
    edges.push(edge);
  }
  return edges;
}

/** 逐图规整：复用单图 normalizeWorldDesign（合入世界级 scene 字段以便推断 mapPlan）。 */
function normalizeMap(worldLevel, rawMap, index) {
  const id = typeof rawMap?.id === "string" && rawMap.id ? rawMap.id : `map_${index + 1}`;
  const name = typeof rawMap?.name === "string" && rawMap.name ? rawMap.name : id;
  const merged = normalizeWorldDesign({
    sceneType: worldLevel.sceneType,
    timeConfig: worldLevel.timeConfig,
    worldDescription: worldLevel.worldDescription,
    mapPlan: rawMap?.mapPlan,
    regions: Array.isArray(rawMap?.regions) ? rawMap.regions : [],
    interactiveElements: Array.isArray(rawMap?.interactiveElements) ? rawMap.interactiveElements : [],
    characters: Array.isArray(rawMap?.characters) ? rawMap.characters : [],
  });
  return {
    id,
    name,
    mapDescription: typeof rawMap?.mapDescription === "string" ? rawMap.mapDescription : "",
    mapPlan: merged.mapPlan,
    regions: merged.regions,
    interactiveElements: merged.interactiveElements,
    // 角色天然带 mapId（归属唯一）。
    characters: merged.characters.map((c) => ({ ...c, mapId: id })),
    locations: merged.locations,
  };
}

/** 把（离线或真实 LLM 的）原始多图设计规整为统一结构。纯函数、确定性。 */
export function normalizeMultiMapDesign(raw) {
  const worldLevel = {
    feasible: true,
    contentLanguage: raw?.contentLanguage === "en" ? "en" : "zh",
    worldName: typeof raw?.worldName === "string" ? raw.worldName : "未命名世界",
    worldDescription: typeof raw?.worldDescription === "string" ? raw.worldDescription : "",
    worldSocialContext: typeof raw?.worldSocialContext === "string" ? raw.worldSocialContext : "",
    sceneType: raw?.sceneType === "open" ? "open" : "closed",
    timeConfig: raw?.timeConfig,
    sceneTransitionText: raw?.sceneTransitionText,
    worldActions: Array.isArray(raw?.worldActions) ? raw.worldActions : [],
  };

  // 世界级 scene/时间/动作规整（借单图规整器算 timeConfig/multiDay/worldActions）。
  const worldNorm = normalizeWorldDesign({
    sceneType: worldLevel.sceneType,
    timeConfig: worldLevel.timeConfig,
    sceneTransitionText: worldLevel.sceneTransitionText,
    worldActions: worldLevel.worldActions,
    worldDescription: worldLevel.worldDescription,
    worldSocialContext: worldLevel.worldSocialContext,
  });

  const rawMaps = Array.isArray(raw?.maps) ? raw.maps : [];
  const maps = rawMaps.map((m, i) => normalizeMap(worldLevel, m, i));
  const validIds = new Set(maps.map((m) => m.id));
  const mapGraph = normalizeMapGraph(raw?.mapGraph, validIds);

  return {
    feasible: true,
    contentLanguage: worldLevel.contentLanguage,
    worldName: worldLevel.worldName,
    worldDescription: worldLevel.worldDescription,
    worldSocialContext: worldNorm.worldSocialContext,
    sceneType: worldNorm.sceneType,
    timeConfig: worldNorm.timeConfig,
    multiDay: worldNorm.multiDay,
    worldActions: worldNorm.worldActions,
    maps,
    mapGraph,
  };
}

/**
 * 离线确定性多图设计：固定的「主街 + 衙门」两张联通图。
 * 不依赖挂钟/随机；同输入 → 逐字段一致（WX-MAP-AC-001）。
 */
export function buildOfflineMultiMapDesign(userPrompt) {
  const worldName = typeof userPrompt === "string" && userPrompt.trim() ? "汴京" : "汴京";
  return {
    feasible: true,
    contentLanguage: "zh",
    worldName,
    worldDescription: "宋朝汴京：热闹的工笔画夜市主街，北端街口通向一座衙门。街上摊贩往来，衙门里差役办差，暗藏当铺失窃的小案。",
    worldSocialContext: "这是北宋汴京的市井，主街上多是摊贩与过路客，衙门里则是官差。陌生人搭话多从买卖、问路或办差开始。",
    sceneType: "open",
    timeConfig: { startTime: "19:00", endTime: "02:00", displayFormat: "ancient_chinese" },
    sceneTransitionText: {
      endOfDayText: "夜市灯火渐次熄灭，摊贩们收拾归家，街市慢慢沉寂。",
      newDayText: "暮色四合，华灯初上，汴京的夜市又热闹起来了。",
    },
    worldActions: [
      {
        id: "stroll_and_observe",
        name: "闲逛观察",
        description: "在场景里走动，观察周围的人与事。",
        duration: 2,
        effects: [{ type: "character_need", target: "curiosity", value: 8 }],
      },
    ],
    maps: [
      {
        id: "main_street",
        name: "主街",
        mapDescription: "正上方俯视的工笔画夜市主街，青石板路横贯画面，两侧木制摊位与店铺，北端有通往衙门的街口，暖黄配色。",
        mapPlan: {
          buildingMode: "mostly_scenic",
          compositionNotes: "主街横贯左右，摊位沿街分布，北端街口通衙门。",
          worldFunctionSummary: "夜市主街，闲逛、买卖与社交。",
          regionDesignNotes: "左侧当铺为可进入建筑，其余为路边摊。",
        },
        regions: [
          {
            id: "pawn_shop",
            name: "当铺",
            description: "经营典当业的临街店铺。",
            type: "building",
            enterable: true,
            shapeConstraint: "rectangular",
            placementHint: "街道左侧",
            visualDescription: "俯视无顶木屋，内有柜台货架",
            expectedObjects: ["木质柜台", "货架"],
            interactions: [
              { id: "browse_pawned_goods", name: "浏览典当品", description: "看看橱中典当物。", duration: 2, effects: [{ type: "character_need", target: "curiosity", value: 5 }] },
              { id: "pawn_item", name: "典当物品", description: "把物品典当给掌柜换钱。", duration: 3, requiresAnchor: true, effects: [{ type: "character_need", target: "money", value: 20 }] },
            ],
          },
        ],
        interactiveElements: [
          {
            id: "noodle_stall",
            name: "面摊",
            description: "卖热汤面的路边摊。",
            visualDescription: "俯视小木摊，红布顶棚",
            placementHint: "街道中央",
            interactions: [
              { id: "buy_noodles", name: "买碗面", description: "向摊主买一碗热汤面。", duration: 1, requiresAnchor: true, effects: [{ type: "character_need", target: "hunger", value: 15 }] },
            ],
          },
          {
            id: "fortune_stall",
            name: "算命摊",
            description: "路边算命的小摊。",
            visualDescription: "矮桌小木牌，挂幡",
            placementHint: "街道右侧",
            interactions: [
              { id: "tell_fortune", name: "算一卦", description: "请先生算上一卦。", duration: 3, requiresAnchor: true, effects: [{ type: "character_need", target: "peace", value: 10 }] },
            ],
          },
        ],
        characters: [
          { name: "王掌柜", role: "当铺经营者", personality: "精明谨慎，话里有话。", appearance: "北宋掌柜，黑色方巾，深褐色长褂，腰挂铜钱钥匙串。", appearanceHint: "腰间一串钥匙，像个开店的。", motivation: "找回失窃的贵重典当品。", socialStyle: "ambivert，先观望再搭话。", anchor: { type: "region", targetId: "pawn_shop" }, initialMemories: ["昨夜店里似乎少了一件玉佩。"] },
          { name: "李半仙", role: "算命摊主", personality: "故弄玄虚，爱观察人。", appearance: "北宋术士，青灰道袍，手持卦幡。", appearanceHint: "一身道袍，摊上挂着卦幡。", motivation: "多招揽问卦的客人。", socialStyle: "extrovert，主动招呼路人。", anchor: { type: "element", targetId: "fortune_stall" }, initialMemories: ["最近常有人来问失物。"] },
          { name: "陈阿狗", role: "闲汉", personality: "好奇多嘴，爱凑热闹。", appearance: "粗布短打，挽着袖子的市井青年。", appearanceHint: "穿着随便，到处张望。", motivation: "打听街上的新鲜事。", socialStyle: "extrovert，逢人就聊。", initialMemories: ["听说当铺出了点事。"] },
        ],
      },
      {
        id: "yamen",
        name: "衙门",
        mapDescription: "正上方俯视的宋代衙门庭院，中央公堂，两侧厢房，南面大门通向主街，青砖灰瓦。",
        mapPlan: {
          buildingMode: "mostly_enterable",
          compositionNotes: "中央公堂，两侧厢房，南门朝主街。",
          worldFunctionSummary: "衙门：办案、问讯与值守。",
          regionDesignNotes: "公堂与差役房均可进入，南门连主街。",
        },
        regions: [
          {
            id: "main_hall",
            name: "公堂",
            description: "审案问讯的正堂。",
            type: "building",
            enterable: true,
            shapeConstraint: "rectangular",
            placementHint: "庭院中央",
            visualDescription: "俯视无顶大堂，公案与坐席",
            expectedObjects: ["公案", "坐席"],
            interactions: [
              { id: "report_case", name: "报案", description: "向捕头陈述案情。", duration: 3, requiresAnchor: true, effects: [{ type: "character_need", target: "peace", value: 8 }] },
            ],
          },
          {
            id: "duty_room",
            name: "差役房",
            description: "差役歇脚值守的厢房。",
            type: "building",
            enterable: true,
            shapeConstraint: "rectangular",
            placementHint: "庭院东侧",
            visualDescription: "俯视无顶厢房，长凳与兵器架",
            expectedObjects: ["长凳", "兵器架"],
            interactions: [
              { id: "rest_in_duty_room", name: "歇脚", description: "在差役房里歇一歇。", duration: 2, effects: [{ type: "character_need", target: "energy", value: 10 }] },
            ],
          },
        ],
        interactiveElements: [
          {
            id: "notice_board",
            name: "告示牌",
            description: "张贴官府告示的木牌。",
            visualDescription: "立式木牌，贴有纸张",
            placementHint: "南门内侧",
            interactions: [
              { id: "read_notice", name: "看告示", description: "看看官府最近的告示。", duration: 1, effects: [{ type: "character_need", target: "curiosity", value: 4 }] },
            ],
          },
        ],
        characters: [
          { name: "苏捕头", role: "捕头", personality: "刚正干练，盘问犀利。", appearance: "北宋捕头，黑色官帽，深色公服，腰挂佩刀。", appearanceHint: "官帽公服佩刀，像个办差的。", motivation: "查清当铺失窃案。", socialStyle: "ambivert，问案时步步紧逼。", anchor: { type: "region", targetId: "main_hall" }, initialMemories: ["接到当铺失窃的报案。"] },
          { name: "张三", role: "差役", personality: "本分听令，话不多。", appearance: "北宋差役，青色短打公服，束发。", appearanceHint: "一身差役公服。", motivation: "守好衙门、听候差遣。", socialStyle: "introvert，少言。", initialMemories: ["近来衙门盘查得紧。"] },
        ],
      },
    ],
    mapGraph: [
      { fromMapId: "main_street", toMapId: "yamen", fromSide: "north", toSide: "south", name: "通往衙门的街口" },
      { fromMapId: "yamen", toMapId: "main_street", fromSide: "south", toSide: "north", name: "衙门大门" },
    ],
  };
}

/**
 * 设计一个多图世界。离线 → 确定性「主街+衙门」；在线 → 调 LLM（design-world-multi.md）。
 * 返回规整后的设计；当 maps≥2 时强制要求连通（WX-MAP-AC-001）。
 */
export async function designMultiMapWorld(userPrompt) {
  let raw;
  if (isOfflineOrchestrator()) {
    raw = buildOfflineMultiMapDesign(userPrompt);
  } else {
    const { chatJSON } = await import("./models/llm-client.mjs");
    const template = readFileSync(join(__dirname, "../prompts/design-world-multi.md"), "utf-8");
    const prompt = template.replace(/\{\{userPrompt\}\}/g, userPrompt ?? "");
    raw = await chatJSON({
      systemMessage: "You are an expert world designer for AI social simulations. Always respond with valid JSON.",
      userMessage: prompt,
      temperature: 0.7,
      maxTokens: 32768,
    });
    if (raw?.feasible === false) {
      const reason = typeof raw?.infeasibleReason === "string" ? raw.infeasibleReason : "当前需求超出生成上限";
      throw new Error(`无法生成该世界：${reason}`);
    }
  }

  const design = normalizeMultiMapDesign(raw);

  if (!design.maps.length) {
    throw new Error("MultiMapDesigner: 设计中没有任何地图");
  }
  const mapIds = design.maps.map((m) => m.id);
  if (mapIds.length >= 2 && !isMapGraphConnected(mapIds, design.mapGraph)) {
    throw new Error("MultiMapDesigner: mapGraph 不连通（存在无法到达的地图）");
  }
  return design;
}
