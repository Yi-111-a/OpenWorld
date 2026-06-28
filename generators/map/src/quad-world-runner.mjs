// generators/map/src/quad-world-runner.mjs
// WX-MAP-REQ-008 — 无缝 2×2 大世界**确定性拼装**：四块 block → 四张连通地图 + mapGraph（东↔西、南↔北，双向）。
//
// 复用 Phase 2 的 writeMultiMapWorld（离线确定性合成 + solvePortals）：本模块只负责
// (a) 把四块排成 2×2 并生成正确对位的 mapGraph，(b) 提供一份确定性默认 quad 设计。
// 接缝主路 = 各块在接缝边凿开的可走缺口 + 全通的内部路网；portal 落点在路上、BFS 连通。
// 同输入逐字节复现（无挂钟 / 随机）。真实接缝皮肤（seam-conditioning）为可选叠加，不改本拼装的真值。

import { mkdirSync, writeFileSync, readFileSync, copyFileSync, readdirSync, existsSync, statSync } from "fs";
import { join, dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { writeMultiMapWorld, generateMultiMapAssets } from "./multi-map-runner.mjs";
import { buildTMJ } from "./utils/tmj-builder.mjs";
import { writeVendorsJson } from "../../economy/src/vendor-generator.mjs";
import { solveBlockLayout, deriveCollision, renderLayoutBackground, TILE } from "./quad-layout.mjs";

const QWR_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

// 扫描示例世界里现成的角色精灵文件夹（含 spritesheet.png，帧尺寸 170×204 与客户端一致）。确定性排序。
function listExampleSpriteDirs() {
  const libDir = join(QWR_ROOT, "library", "worlds");
  if (!existsSync(libDir)) return [];
  const out = [];
  for (const world of readdirSync(libDir).sort()) {
    const charsDir = join(libDir, world, "characters");
    if (!existsSync(charsDir)) continue;
    for (const c of readdirSync(charsDir).sort()) {
      const dir = join(charsDir, c);
      if (statSync(dir).isDirectory() && existsSync(join(dir, "spritesheet.png"))) out.push(dir);
    }
  }
  return out;
}

/**
 * 复用示例世界的角色精灵：为每个 NPC（按 index 循环取一个示例精灵）写出
 * <outDir>/characters/<npcId>/{spritesheet.png, spritesheet-raw.png, metadata.json}，
 * 使 NPC 在客户端渲染、可点选接管。确定性、离线、无 API。无示例精灵时跳过（NPC 不渲染，但不报错）。
 */
export function copyExampleSpritesFor(outDir, characterIndex) {
  const sources = listExampleSpriteDirs();
  if (sources.length === 0) return 0;
  let copied = 0;
  characterIndex.forEach((c, i) => {
    const src = sources[i % sources.length];
    const dstDir = join(outDir, "characters", c.id);
    mkdirSync(dstDir, { recursive: true });
    for (const f of ["spritesheet.png", "spritesheet-raw.png"]) {
      if (existsSync(join(src, f))) copyFileSync(join(src, f), join(dstDir, f));
    }
    // metadata：沿用示例帧布局，仅改 id/name 对应本 NPC。
    let meta = { frameWidth: 170, frameHeight: 204, columns: 6, rows: 5 };
    if (existsSync(join(src, "metadata.json"))) {
      try {
        meta = JSON.parse(readFileSync(join(src, "metadata.json"), "utf-8"));
      } catch {
        // 损坏则用默认帧布局（不抛）。
      }
    }
    meta.id = c.id;
    meta.name = c.name;
    writeFileSync(join(dstDir, "metadata.json"), JSON.stringify(meta, null, 2));
    copied++;
  });
  return copied;
}

// 2×2 固定块位（行_列）。
export const QUAD_POSITIONS = [
  { row: 0, col: 0 },
  { row: 0, col: 1 },
  { row: 1, col: 0 },
  { row: 1, col: 1 },
];

export function quadId(row, col) {
  return `q_${row}_${col}`;
}

/**
 * 由 2×2 块位推导无向邻接（东↔西、南↔北）。返回 4 条无向边（每条带两端 side）。
 * @returns {Array<{ a:string, aSide:string, b:string, bSide:string }>}
 */
export function quadAdjacency() {
  const edges = [];
  // 水平相邻：同一行，左块 east ↔ 右块 west。
  for (let row = 0; row < 2; row++) {
    edges.push({ a: quadId(row, 0), aSide: "east", b: quadId(row, 1), bSide: "west" });
  }
  // 垂直相邻：同一列，上块 south ↔ 下块 north。
  for (let col = 0; col < 2; col++) {
    edges.push({ a: quadId(0, col), aSide: "south", b: quadId(1, col), bSide: "north" });
  }
  return edges;
}

const SIDE_NAME_ZH = { north: "北口", south: "南口", east: "东口", west: "西口" };

/**
 * 把 quad（四块设计）规整成 writeMultiMapWorld 可消费的 { maps[], mapGraph[] } 设计。
 * quad.blocks：长度 4 的数组，每项 { row, col, name?, mapDescription?, regions?, interactiveElements?, characters? }。
 * 纯函数、确定性：mapGraph 为 4 条无向邻接展开的 8 条有向边，fromSide/toSide 对位正确。
 */
export function buildQuadMapDesign(quad = {}) {
  const blocks = Array.isArray(quad.blocks) ? quad.blocks : [];
  if (blocks.length !== 4) {
    throw new Error(`buildQuadMapDesign: 需要恰好 4 块，收到 ${blocks.length}`);
  }
  const maps = blocks.map((b) => {
    const id = quadId(b.row, b.col);
    return {
      id,
      name: b.name || id,
      mapDescription: b.mapDescription || "",
      regions: Array.isArray(b.regions) ? b.regions : [],
      interactiveElements: Array.isArray(b.interactiveElements) ? b.interactiveElements : [],
      characters: Array.isArray(b.characters) ? b.characters : [],
    };
  });

  const ids = new Set(maps.map((m) => m.id));
  const mapGraph = [];
  for (const e of quadAdjacency()) {
    if (!ids.has(e.a) || !ids.has(e.b)) continue;
    mapGraph.push({ fromMapId: e.a, toMapId: e.b, fromSide: e.aSide, toSide: e.bSide, name: `${e.a} ${SIDE_NAME_ZH[e.aSide]} → ${e.b}` });
    mapGraph.push({ fromMapId: e.b, toMapId: e.a, fromSide: e.bSide, toSide: e.aSide, name: `${e.b} ${SIDE_NAME_ZH[e.bSide]} → ${e.a}` });
  }

  return {
    worldName: quad.worldName || "无缝四方原野",
    worldDescription: quad.worldDescription || "由四块连续地块拼成的无缝原野，草地、河渠与主路在接缝处自然延续。",
    worldSocialContext: quad.worldSocialContext || "四方原野上散落着村户与摊贩，往来者多以买卖、问路相识。",
    contentLanguage: quad.contentLanguage === "en" ? "en" : "zh",
    sceneType: quad.sceneType === "closed" ? "closed" : "open",
    timeConfig: quad.timeConfig || { startTime: "08:00", endTime: "18:00", displayFormat: "modern" },
    worldActions: Array.isArray(quad.worldActions) ? quad.worldActions : [],
    maps,
    mapGraph,
  };
}

/**
 * 确定性默认 quad 设计：四块连续原野（草 / 水 / 路），每块一处可进入屋舍 + 一个路边摊 + 若干住户。
 * 无挂钟 / 随机 → 同输入逐字节复现。
 */
export function defaultQuadDesign() {
  const block = (row, col, name, desc, cottageId, cottageName, stallId, stallName, npcs) => ({
    row,
    col,
    name,
    mapDescription: desc,
    regions: [
      {
        id: cottageId,
        name: cottageName,
        description: "可进入的乡间屋舍。",
        type: "building",
        enterable: true,
        shapeConstraint: "rectangular",
        placementHint: "地块一隅",
        visualDescription: "俯视无顶木屋，内有桌椅与灶台",
        expectedObjects: ["木桌", "灶台"],
        interactions: [
          { id: `rest_${cottageId}`, name: "歇脚", description: "在屋里歇一歇。", duration: 2, effects: [{ type: "character_need", target: "energy", value: 10 }] },
        ],
      },
    ],
    interactiveElements: [
      {
        id: stallId,
        name: stallName,
        description: "路边的小摊。",
        visualDescription: "俯视小木摊，布顶棚",
        placementHint: "主路旁",
        interactions: [
          { id: `browse_${stallId}`, name: "看看货", description: "看看摊上的货。", duration: 1, effects: [{ type: "character_need", target: "curiosity", value: 5 }] },
        ],
      },
    ],
    characters: npcs.map((n) => ({
      name: n.name,
      role: n.role,
      personality: n.personality,
      appearance: n.appearance,
      appearanceHint: n.appearanceHint,
      motivation: n.motivation,
      socialStyle: n.socialStyle || "ambivert",
      ...(n.anchorRegion ? { anchor: { type: "region", targetId: n.anchorRegion } } : {}),
      initialMemories: n.initialMemories || [],
    })),
  });

  return {
    worldName: "无缝四方原野",
    worldDescription: "由四块连续地块拼成的无缝原野：西北草甸、东北河渠、西南田垄、东南村集，主路在接缝处自然延续。",
    contentLanguage: "zh",
    sceneType: "open",
    timeConfig: { startTime: "08:00", endTime: "18:00", displayFormat: "modern" },
    blocks: [
      block(
        0, 0, "西北草甸", "正上方俯视的草甸地块，主路自东缘与南缘延入，绿草与碎石点缀。",
        "meadow_hut", "牧人小屋", "herb_stall", "草药摊",
        [
          { name: "牧老汉", role: "牧人", personality: "憨厚少言。", appearance: "粗布短打的老牧人，肩搭草绳。", appearanceHint: "肩上一截草绳。", motivation: "把羊群照看好。", socialStyle: "introvert", anchorRegion: "meadow_hut", initialMemories: ["草甸东头新开了条主路。"] },
          { name: "采药娘", role: "药贩", personality: "爽利健谈。", appearance: "背药篓的村妇。", appearanceHint: "背着药篓。", motivation: "多采些草药换钱。", socialStyle: "extrovert", initialMemories: ["最近来往的客商多了。"] },
        ],
      ),
      block(
        0, 1, "东北河渠", "正上方俯视的河渠地块，主路自西缘与南缘延入，一道水渠贯穿、上架木桥。",
        "ferry_house", "渡口屋", "fish_stall", "鱼摊",
        [
          { name: "摆渡翁", role: "船夫", personality: "稳重和气。", appearance: "戴斗笠的老船夫。", appearanceHint: "头戴斗笠。", motivation: "守好渡口。", socialStyle: "ambivert", anchorRegion: "ferry_house", initialMemories: ["渠上的木桥刚修过。"] },
          { name: "渔家女", role: "鱼贩", personality: "麻利直爽。", appearance: "挽袖的渔家女。", appearanceHint: "挽着袖子。", motivation: "把今早的鲜鱼卖完。", socialStyle: "extrovert", initialMemories: ["河里今早收成不错。"] },
        ],
      ),
      block(
        1, 0, "西南田垄", "正上方俯视的田垄地块，主路自北缘与东缘延入，一畦畦农田整齐排布。",
        "farm_shed", "农具棚", "grain_stall", "粮摊",
        [
          { name: "田大伯", role: "农夫", personality: "勤恳实在。", appearance: "戴草帽的农夫。", appearanceHint: "头戴草帽。", motivation: "照看好这片田。", socialStyle: "introvert", anchorRegion: "farm_shed", initialMemories: ["北边接来的主路方便了运粮。"] },
          { name: "粮贩子", role: "粮商", personality: "精打细算。", appearance: "挑担的粮商。", appearanceHint: "挑着粮担。", motivation: "低买高卖。", socialStyle: "extrovert", initialMemories: ["今年新粮价钱看涨。"] },
        ],
      ),
      block(
        1, 1, "东南村集", "正上方俯视的村集地块，主路自北缘与西缘延入，摊棚沿街排布、热闹些许。",
        "tea_house", "茶寮", "cloth_stall", "布摊",
        [
          { name: "茶博士", role: "茶寮掌柜", personality: "健谈周到。", appearance: "系围裙的茶寮掌柜。", appearanceHint: "系着围裙。", motivation: "招揽歇脚的过客。", socialStyle: "extrovert", anchorRegion: "tea_house", initialMemories: ["村集是四方主路的交汇处。"] },
          { name: "布商", role: "布贩", personality: "和善精明。", appearance: "抱布卷的布商。", appearanceHint: "抱着布卷。", motivation: "卖出几匹好布。", socialStyle: "ambivert", initialMemories: ["四方客商都爱往村集来。"] },
        ],
      ),
    ],
  };
}

/**
 * 写出完整可玩的离线 2×2 大世界 bundle 到 outDir（map/<id>/* + config/world.json + characters + vendors.json）。
 * @param {object} [quad]  默认用 defaultQuadDesign()
 * @param {string} outDir
 */
export async function writeQuadWorld(quad, outDir) {
  const design = buildQuadMapDesign(quad || defaultQuadDesign());
  return writeMultiMapWorld(design, outDir);
}

/** 仅生成 maps 资产（不写 config / 角色），供单测做拓扑 / 连通 / 字节一致比对。 */
export async function generateQuadAssets(quad, outBaseDir) {
  const design = buildQuadMapDesign(quad || defaultQuadDesign());
  return generateMultiMapAssets(design, outBaseDir);
}

// 在中心十字主路上确定性采样导航点（互相连通），供客户端落点 / portal 取点。
function sampleRoadPoints(layout) {
  const pts = [];
  const midY = Math.floor(layout.gridHeight / 2);
  const midX = Math.floor(layout.gridWidth / 2);
  const px = (gx) => gx * TILE + TILE / 2;
  let i = 0;
  for (let gx = 12; gx < layout.gridWidth - 12; gx += 16) {
    if (layout.grid[midY][gx] !== undefined) pts.push({ id: `point_${i++}`, name: `point_${i}`, x: px(gx), y: px(midY), adjacentPointIds: [] });
  }
  for (let gy = 12; gy < layout.gridHeight - 12; gy += 16) {
    pts.push({ id: `point_${i++}`, name: `point_${i}`, x: px(midX), y: px(gy), adjacentPointIds: [] });
  }
  return pts;
}

/**
 * 写出**布局优先大地图**的可玩 2×2 世界 bundle 到 outDir：
 *   每块用 solveBlockLayout（344×192@tile8）→ deriveCollision（同源碰撞）→ renderLayoutBackground（所见即所走背景）。
 * mapGraph portal 落在缝路边中点（在路上、连通）。可选 backgroundOverride（mapId → PNG Buffer）用真实出图皮肤覆盖背景（碰撞不变）。
 * 确定性、离线、无 API。
 * @param {object} [quad]
 * @param {string} outDir
 * @param {{ backgrounds?: Record<string, Buffer> }} [opts]
 */
export async function writeLayoutQuadWorld(quad, outDir, opts = {}) {
  const design = buildQuadMapDesign(quad || defaultQuadDesign());
  const backgrounds = opts.backgrounds || {};

  // 每块接缝边（决定凿哪些缺口 + 放 portal）。
  const seamSidesByMap = new Map(design.maps.map((m) => [m.id, new Set()]));
  for (const e of design.mapGraph) {
    if (e.fromSide && seamSidesByMap.has(e.fromMapId)) seamSidesByMap.get(e.fromMapId).add(e.fromSide);
  }

  const layouts = new Map();
  const enrichedMaps = [];
  for (const map of design.maps) {
    const seamSides = [...(seamSidesByMap.get(map.id) || [])];
    const layout = solveBlockLayout(map.id, seamSides);
    layouts.set(map.id, layout);
    const collision = deriveCollision(layout);
    const W = layout.gridWidth * TILE;
    const H = layout.gridHeight * TILE;

    const mapDir = join(outDir, "map", map.id);
    mkdirSync(mapDir, { recursive: true });

    const tmj = buildTMJ({
      gridWidth: layout.gridWidth,
      gridHeight: layout.gridHeight,
      tileSize: TILE,
      collisionGrid: collision,
      regions: [],
      interactiveObjects: [],
      backgroundImage: "06-background.png",
    });
    writeFileSync(join(mapDir, "06-final.tmj"), JSON.stringify(tmj, null, 2));

    // 背景：优先真实出图皮肤覆盖（碰撞不变），否则程序化同源背景。
    const bg = backgrounds[map.id] || renderLayoutBackground(layout);
    writeFileSync(join(mapDir, "06-background.png"), bg);

    writeFileSync(
      join(mapDir, "05-walkable-grid.json"),
      JSON.stringify({ gridWidth: layout.gridWidth, gridHeight: layout.gridHeight, tileSize: TILE, grid: collision }, null, 2),
    );
    writeFileSync(
      join(mapDir, "metadata.json"),
      JSON.stringify({ mapId: map.id, name: map.name, gridWidth: layout.gridWidth, gridHeight: layout.gridHeight, tileSize: TILE, layoutTruth: true }, null, 2),
    );

    enrichedMaps.push({
      id: map.id,
      name: map.name,
      locations: [{ id: "main_area", name: map.name || map.id, description: map.mapDescription || "", adjacentLocations: [], objects: [] }],
      mainAreaPoints: sampleRoadPoints(layout),
      worldSize: { width: W, height: H, tileSize: TILE, gridWidth: layout.gridWidth, gridHeight: layout.gridHeight },
      assets: {
        tmj: `map/${map.id}/06-final.tmj`,
        background: `map/${map.id}/06-background.png`,
        walkableGrid: `map/${map.id}/05-walkable-grid.json`,
      },
      characters: map.characters || [],
    });
  }

  // mapGraph：portal 落缝路边中点（像素中心）。
  const pxCenter = (cell) => ({ x: cell.x * TILE + TILE / 2, y: cell.y * TILE + TILE / 2 });
  const mapGraph = design.mapGraph.map((e) => {
    const out = { ...e };
    const fl = layouts.get(e.fromMapId);
    const tl = layouts.get(e.toMapId);
    if (fl && fl.portalCenters[e.fromSide]) out.fromPortal = pxCenter(fl.portalCenters[e.fromSide]);
    if (tl && tl.portalCenters[e.toSide]) out.toPortal = pxCenter(tl.portalCenters[e.toSide]);
    return out;
  });

  // 写 config。
  const configDir = join(outDir, "config");
  mkdirSync(configDir, { recursive: true });
  const scene = {
    sceneType: design.sceneType,
    startTime: design.timeConfig?.startTime ?? "08:00",
    tickDurationMinutes: design.timeConfig?.tickDurationMinutes ?? 15,
    maxTicks: design.timeConfig?.maxTicks ?? null,
    displayFormat: design.timeConfig?.displayFormat ?? "modern",
    description: design.worldDescription ?? "",
    multiDay: design.multiDay ?? { enabled: design.sceneType === "open", endOfDayText: "", newDayText: "", nextDayStartTime: design.timeConfig?.startTime ?? "08:00" },
  };
  const worldConfig = {
    worldName: design.worldName,
    worldDescription: design.worldDescription ?? "",
    worldSocialContext: design.worldSocialContext ?? "",
    contentLanguage: design.contentLanguage ?? "zh",
    scene,
    worldActions: design.worldActions ?? [],
    maps: enrichedMaps.map((m) => ({ id: m.id, name: m.name, locations: m.locations, mainAreaPoints: m.mainAreaPoints, worldSize: m.worldSize, assets: m.assets })),
    mapGraph,
    metadata: { offline: true, multiMap: true, layoutTruth: true, quad: true },
    originalPrompt: design.worldDescription ?? "",
  };
  writeFileSync(join(configDir, "world.json"), JSON.stringify(worldConfig, null, 2));
  writeFileSync(join(configDir, "scene.json"), JSON.stringify({ ...scene, worldName: design.worldName, worldDescription: design.worldDescription ?? "", characterCount: enrichedMaps.reduce((n, m) => n + m.characters.length, 0) }, null, 2));

  // 角色档案。
  const charactersDir = join(configDir, "characters");
  mkdirSync(charactersDir, { recursive: true });
  const characterIndex = [];
  for (const m of enrichedMaps) {
    const blockCount = (m.characters || []).length;
    (m.characters || []).forEach((c, i) => {
      const id = `npc_${m.id}_${i}`;
      // Phase 7：给每块第一个 NPC 注入一条 quest-signal 记忆（捎话给同块第二个 NPC）→ seedQuests 派生可完成的 talk 任务。
      const baseMemories = Array.isArray(c.initialMemories)
        ? c.initialMemories.filter((mm) => mm && typeof mm === "object")
        : [];
      const questMemories =
        i === 0 && blockCount >= 2
          ? [
              {
                type: "experience",
                content: `想请人去找${(m.characters[1] && m.characters[1].name) || "邻里"}打听些消息。`,
                importance: 8,
                emotionalValence: 0,
                emotionalIntensity: 2,
                relatedCharacters: [`npc_${m.id}_1`],
                relatedLocation: "main_area",
                tags: ["info", "quest"],
              },
            ]
          : [];
      const profile = {
        id,
        name: c.name,
        role: c.role || "NPC",
        nickname: c.name,
        personality: c.personality || "",
        appearance: c.appearance || "",
        appearanceHint: c.appearanceHint || "",
        motivation: c.motivation || "",
        socialStyle: c.socialStyle || "ambivert",
        initialMemories: [...questMemories, ...baseMemories],
        startPosition: { locationId: "main_area" },
        mapId: m.id,
      };
      writeFileSync(join(charactersDir, `${id}.json`), JSON.stringify(profile, null, 2));
      characterIndex.push({ id, name: c.name, mapId: m.id });
    });
  }
  writeFileSync(join(configDir, "characters-index.json"), JSON.stringify(characterIndex, null, 2));

  // 复用示例世界精灵，让 NPC 可见、可点选接管（无精灵则跳过）。
  const spritesCopied = copyExampleSpritesFor(outDir, characterIndex);

  writeVendorsJson(outDir);
  return { worldConfig, maps: enrichedMaps, mapGraph, characterIndex, spritesCopied };
}
