/**
 * 新链路 C · 组装层 (Step: Build)
 * 把 runDir 里的产物(world-design.json / layout.json / tiles/ / walk/)组装成一个
 * WorldX 客户端/服务端可直接加载的可玩 bundle，输出到 output/worlds/<worldId>/。
 *
 * 目录结构镜像现有可玩世界 output/worlds/daguanyuan-play/：
 *   config/world.json      —— worldName/scene/maps[每格一图,含 worldSize+assets]/mapGraph[相邻格边缘吸附 portal]
 *   config/scene.json      —— 与 world.json.scene 一致（服务端 loadSceneConfig 会 merge）
 *   config/characters/*.json + characters-index.json —— 每个角色落到对应格,坐标吸附到该格可走中心
 *   map/cell_R_C/06-background.png  —— 取自 runDir/tiles/cell_R_C.png,统一 1024²
 *   map/cell_R_C/05-walkable-grid.json —— copy 自 runDir/walk/cell_R_C/05-walkable-grid.json
 *   map/cell_R_C/06-final.tmj —— background imagelayer + collision tilelayer(由 walkgrid 写入)
 *
 * 复用思路完全对齐 generators/build-play-world.mjs（换背景+walkgrid→吸附 portal→重映射 NPC）
 * 与 generators/fix-tmj-collision.mjs（walkgrid→TMJ collision 图层）。区别：数据源换成 runDir 产物，
 * 网格为任意 gridCols×gridRows（不局限 3×3）。
 *
 * CLI（自测）：node generators/worldgen/build-world.mjs <runDir> [worldId]
 */

import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync, copyFileSync } from "fs";
import { join, dirname, basename } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "../..");

// 与 daguanyuan-play 一致的画布/网格常量。
const PXW = 1024;
const PXH = 1024;
const TILE = 16;
const GN = 64; // 每格 64×64 网格

function assert(cond, message) {
  if (!cond) throw new Error(`[worldgen/build] ${message}`);
}

function readJSON(path) {
  return JSON.parse(readFileSync(path, "utf-8"));
}

export function cellKey(row, col) {
  return `cell_${row}_${col}`;
}

// ---------- sharp 惰性加载（仅在需要缩放背景时）----------
let _sharp = null;
async function getSharp() {
  if (_sharp === null) {
    _sharp = (await import("sharp")).default;
  }
  return _sharp;
}

/**
 * 把一张背景图落到 1024²PNG。若 sharp 不可用或读图失败，退回直接拷贝原文件（离线 fixture 用）。
 * 返回是否用 sharp 处理。
 */
async function writeBackground(srcPng, destPng) {
  try {
    const sharp = await getSharp();
    await sharp(readFileSync(srcPng)).resize(PXW, PXH, { fit: "fill" }).png().toFile(destPng);
    return true;
  } catch (err) {
    // 离线/无 sharp/占位图：直接拷贝，保证 bundle 结构完整。
    copyFileSync(srcPng, destPng);
    return false;
  }
}

// ---------- 可走网格 & 吸附 ----------

function normalizeWalkGrid(raw) {
  // 契约：{ gridWidth:64, gridHeight:64, grid:[[0/1]] }（0=可走,1=挡）。
  assert(raw && Array.isArray(raw.grid), "walkable-grid 缺少 grid 数组");
  const gw = raw.gridWidth || GN;
  const gh = raw.gridHeight || GN;
  return { gridWidth: gw, gridHeight: gh, tileSize: raw.tileSize || TILE, grid: raw.grid };
}

/** BFS 找最近可走格中心像素坐标；(x,y) 已在可走格则原样返回。复用 build-play-world.mjs 的 snap 思路。 */
function snapToWalkable(grid, x, y) {
  const gh = grid.length;
  const gw = grid[0] ? grid[0].length : 0;
  if (gw === 0 || gh === 0) return { x, y };
  let gx = Math.max(0, Math.min(gw - 1, Math.floor(x / TILE)));
  let gy = Math.max(0, Math.min(gh - 1, Math.floor(y / TILE)));
  if (grid[gy][gx] === 0) return { x, y };
  const seen = new Set([gy * gw + gx]);
  const q = [[gx, gy]];
  let qi = 0;
  while (qi < q.length) {
    const [cx, cy] = q[qi++];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
      const k = ny * gw + nx;
      if (seen.has(k)) continue;
      seen.add(k);
      if (grid[ny][nx] === 0) return { x: (nx * TILE + TILE / 2) | 0, y: (ny * TILE + TILE / 2) | 0 };
      q.push([nx, ny]);
    }
  }
  return { x, y };
}

/** 返回该格「可走中心」的像素坐标：以几何中心为起点，吸附到最近可走格。 */
function walkableCenter(grid) {
  return snapToWalkable(grid, (PXW / 2) | 0, (PXH / 2) | 0);
}

// ---------- TMJ collision（复用 fix-tmj-collision.mjs 的写法）----------

/**
 * 用 walkgrid 生成一张含 background imagelayer + collision tilelayer 的 TMJ。
 * 0=可走→0；1=阻挡→blockedGid(=1)。镜像 fix-tmj-collision.mjs 的 collision 写入逻辑。
 */
function buildTmj(wg, backgroundName) {
  const W = wg.gridWidth;
  const H = wg.gridHeight;
  const blockedGid = 1;
  const data = new Array(W * H);
  for (let gy = 0; gy < H; gy++) {
    for (let gx = 0; gx < W; gx++) {
      data[gy * W + gx] = wg.grid[gy][gx] === 1 ? blockedGid : 0;
    }
  }
  return {
    compressionlevel: -1,
    width: W,
    height: H,
    tilewidth: TILE,
    tileheight: TILE,
    infinite: false,
    orientation: "orthogonal",
    renderorder: "right-down",
    tiledversion: "1.10.2",
    type: "map",
    version: "1.10",
    layers: [
      {
        id: 1,
        name: "background",
        type: "imagelayer",
        image: backgroundName,
        imagewidth: PXW,
        imageheight: PXH,
        opacity: 1,
        visible: true,
        x: 0,
        y: 0,
      },
      {
        id: 2,
        name: "collision",
        type: "tilelayer",
        data,
        width: W,
        height: H,
        opacity: 1,
        visible: true,
        x: 0,
        y: 0,
      },
      { id: 3, name: "regions", type: "objectgroup", objects: [], opacity: 1, visible: true, x: 0, y: 0, draworder: "topdown" },
      { id: 4, name: "interactive_objects", type: "objectgroup", objects: [], opacity: 1, visible: true, x: 0, y: 0, draworder: "topdown" },
    ],
    nextlayerid: 5,
    nextobjectid: 1,
  };
}

// ---------- mapGraph portal（重叠带街道交叉检测,升级自 build-play-world.mjs 的边缘吸附）----------

// 相邻两格共享 OVERLAP 重叠带(画面逐像素一致,FrameRonin/slice 管线保证)。
// 传送口 = 真实街道穿过接缝的位置:取重叠带中线在两格网格里的对应采样列(行),
// 找「两侧都可走」的行(列) → 连续段聚簇 = 一条街 → 每簇放一对双向 portal(取最宽的前 2 簇)。
// 一簇都没有 → 退化为共享边中点 + BFS 吸附(保证每对相邻图至少 1 个口)。
const OVERLAP_FRAC = 0.15;

/** 找 A/B 两格沿共享边的街道交叉簇。horizontal=true 表示 A|B 左右相邻(扫行),否则上下相邻(扫列)。 */
function detectCrossings(ga, gb, horizontal) {
  const n = ga.length; // 64
  // 重叠带中线:世界位置 = (1-OVERLAP/2) 单位 → A 侧网格坐标 ≈ 59;B 侧 ≈ 4。
  const aIdx = Math.min(n - 1, Math.round((1 - OVERLAP_FRAC / 2) * n));
  const bIdx = Math.max(0, Math.round((OVERLAP_FRAC / 2) * n));
  const hits = [];
  for (let t = 0; t < n; t++) {
    const aWalk = horizontal ? ga[t][aIdx] === 0 : ga[aIdx][t] === 0;
    const bWalk = horizontal ? gb[t][bIdx] === 0 : gb[bIdx][t] === 0;
    hits.push(aWalk && bWalk);
  }
  // 连续 true 聚簇
  const clusters = [];
  let start = -1;
  for (let t = 0; t <= n; t++) {
    const on = t < n && hits[t];
    if (on && start === -1) start = t;
    if (!on && start !== -1) { clusters.push({ start, end: t - 1, width: t - start }); start = -1; }
  }
  // 宽度≥2 优先(真街道);全无则放宽到 1。取最宽前 2。
  let good = clusters.filter((c) => c.width >= 2);
  if (!good.length) good = clusters;
  return good.sort((a, b) => b.width - a.width).slice(0, 2).map((c) => ((c.start + c.end) / 2) * TILE + TILE / 2 | 0);
}

function buildMapGraph(gridCols, gridRows, gridOf) {
  const edges = [];
  const EDGE_IN = 8; // 贴边内缩像素（与 daguanyuan-play 的 8/1016 一致）
  const FAR = PXW - EDGE_IN;
  const midY = (PXH / 2) | 0;
  const midX = (PXW / 2) | 0;

  function addPair(aId, bId, aSide, bSide, aXY, bXY) {
    const ga = gridOf[aId];
    const gb = gridOf[bId];
    const aP = ga ? snapToWalkable(ga, aXY.x, aXY.y) : aXY;
    const bP = gb ? snapToWalkable(gb, bXY.x, bXY.y) : bXY;
    edges.push({ fromMapId: aId, toMapId: bId, fromSide: aSide, toSide: bSide, fromPortal: aP, toPortal: bP });
    edges.push({ fromMapId: bId, toMapId: aId, fromSide: bSide, toSide: aSide, fromPortal: bP, toPortal: aP });
  }

  for (let r = 0; r < gridRows; r++) {
    for (let c = 0; c < gridCols; c++) {
      const id = cellKey(r, c);
      // 东邻（同行右侧）:扫重叠带找街道行
      if (c + 1 < gridCols) {
        const east = cellKey(r, c + 1);
        const ys = (gridOf[id] && gridOf[east]) ? detectCrossings(gridOf[id], gridOf[east], true) : [];
        if (ys.length) {
          for (const y of ys) addPair(id, east, "east", "west", { x: FAR, y }, { x: EDGE_IN, y });
        } else {
          addPair(id, east, "east", "west", { x: FAR, y: midY }, { x: EDGE_IN, y: midY }); // 兜底:中点吸附
        }
      }
      // 南邻（同列下方）:扫重叠带找街道列
      if (r + 1 < gridRows) {
        const south = cellKey(r + 1, c);
        const xs = (gridOf[id] && gridOf[south]) ? detectCrossings(gridOf[id], gridOf[south], false) : [];
        if (xs.length) {
          for (const x of xs) addPair(id, south, "south", "north", { x, y: FAR }, { x, y: EDGE_IN });
        } else {
          addPair(id, south, "south", "north", { x: midX, y: FAR }, { x: midX, y: EDGE_IN }); // 兜底
        }
      }
    }
  }
  return edges;
}

// ---------- 角色落格 ----------

/** slugify 中文/英文角色名为稳定 id：优先英文，回退按顺序编号。 */
function characterId(name, index) {
  const ascii = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return ascii ? `npc_${ascii}` : `npc_${index + 1}`;
}

/**
 * 把 world-design.characters 依 layout.cells[*].characters(名字数组)落到对应格。
 * 返回 [{ fileName, profile }]。坐标：该格可走中心。startPosition 用 "main_area"（mapId 决定所在图）。
 */
function assignCharacters(worldDesign, layout, gridOf) {
  const byName = new Map();
  (worldDesign.characters || []).forEach((ch) => {
    if (ch && ch.name) byName.set(ch.name, ch);
  });

  // 名字 -> cellKey（取第一个包含它的格）。
  const nameToCell = new Map();
  for (const [key, cell] of Object.entries(layout.cells || {})) {
    for (const nm of cell.characters || []) {
      if (!nameToCell.has(nm)) nameToCell.set(nm, key);
    }
  }

  const out = [];
  const usedIds = new Set();
  (worldDesign.characters || []).forEach((ch, idx) => {
    if (!ch || !ch.name) return;
    let mapId = nameToCell.get(ch.name);
    if (!mapId || !gridOf[mapId]) {
      // 未在 layout 出现 / 该格无网格 → 落到第一格。
      mapId = Object.keys(gridOf)[0];
    }
    const center = walkableCenter(gridOf[mapId]);

    let id = characterId(ch.name, idx);
    while (usedIds.has(id)) id = `${id}_${idx}`;
    usedIds.add(id);

    const profile = {
      id,
      name: ch.name,
      role: ch.role || "居民",
      nickname: ch.nickname || ch.name,
      personality: ch.personality || "",
      appearanceHint: ch.appearance || ch.appearanceHint || "",
      socialStyle: ch.socialStyle || "",
      coreMotivation: ch.motivation || ch.role || "",
      initialMemories: Array.isArray(ch.initialMemories)
        ? ch.initialMemories.map((m) =>
            typeof m === "string"
              ? { type: "reflection", content: m, importance: 6, relatedLocation: "main_area" }
              : m,
          )
        : [],
      startPosition: "main_area",
      mapId,
      // 落点像素坐标（供渲染/落生成参考；服务端不强依赖，但保留以对齐 build-play-world 精神）。
      spawn: { x: center.x, y: center.y },
    };
    out.push({ fileName: `${id}.json`, profile });
  });
  return out;
}

// ---------- world.json 组装 ----------

function buildWorldJson({ worldId, worldDesign, layout, gridCols, gridRows, gridOf, characters }) {
  const lang = worldDesign.contentLanguage === "en" ? "en" : "zh";
  const scene = {
    sceneType: "open",
    startTime: "08:00",
    tickDurationMinutes: 15,
    maxTicks: null,
    displayFormat: "modern",
    description: worldDesign.worldDescription || "",
    multiDay: { enabled: false, endOfDayText: "", newDayText: "", nextDayStartTime: "08:00" },
  };

  const maps = [];
  for (let r = 0; r < gridRows; r++) {
    for (let c = 0; c < gridCols; c++) {
      const key = cellKey(r, c);
      const cellMeta = (layout.cells || {})[key] || {};
      const name = cellMeta.area || key;
      const center = gridOf[key] ? walkableCenter(gridOf[key]) : { x: 512, y: 512 };
      maps.push({
        id: key,
        name,
        locations: [
          {
            id: "main_area",
            name,
            description: cellMeta.content || "",
            adjacentLocations: [],
            objects: [],
          },
        ],
        mainAreaPoints: [
          { id: "point_0", name: "point_0", x: center.x, y: center.y, adjacentPointIds: [] },
        ],
        worldSize: { width: PXW, height: PXH, tileSize: TILE, gridWidth: GN, gridHeight: GN },
        assets: {
          tmj: `map/${key}/06-final.tmj`,
          background: `map/${key}/06-background.png`,
          walkableGrid: `map/${key}/05-walkable-grid.json`,
        },
        interactionAnchors: [],
      });
    }
  }

  const mapGraph = buildMapGraph(gridCols, gridRows, gridOf);

  return {
    worldName: worldDesign.worldName || worldId,
    worldDescription: worldDesign.worldDescription || "",
    worldSocialContext: worldDesign.worldSocialContext || "",
    contentLanguage: lang,
    scene,
    worldActions: [],
    maps,
    mapGraph,
    metadata: {
      offline: true,
      multiMap: true,
      grid: true,
      global: true,
      gridCols,
      gridRows,
      chain: "C",
    },
    originalPrompt: worldDesign.originalPrompt || worldDesign.worldDescription || "",
  };
}

// ---------- 主流程 ----------

/**
 * @param {object} args
 * @param {string} args.runDir  产物目录 output/worldgen-runs/<runId>
 * @param {string} [args.worldId] 输出世界 id（默认 basename(runDir)）
 * @returns {Promise<{worldDir:string, worldId:string, mapCount:number, characterCount:number, usedSharp:boolean}>}
 */
export async function runBuild({ runDir, worldId }) {
  assert(typeof runDir === "string" && runDir.length > 0, "runDir 必填");
  assert(existsSync(runDir), `runDir 不存在: ${runDir}`);
  const wid = worldId || basename(runDir);
  assert(typeof wid === "string" && wid.length > 0, "worldId 无法确定");

  // ---- 读取上游产物 ----
  const wdPath = join(runDir, "world-design.json");
  const layoutPath = join(runDir, "layout.json");
  assert(existsSync(wdPath), `缺少 world-design.json: ${wdPath}`);
  assert(existsSync(layoutPath), `缺少 layout.json: ${layoutPath}`);
  const worldDesign = readJSON(wdPath);
  const layout = readJSON(layoutPath);

  const gridCols = worldDesign.gridCols;
  const gridRows = worldDesign.gridRows;
  assert(Number.isInteger(gridCols) && gridCols > 0, "world-design.gridCols 无效");
  assert(Number.isInteger(gridRows) && gridRows > 0, "world-design.gridRows 无效");

  // ---- 输出目录 ----
  const worldDir = join(REPO_ROOT, "output", "worlds", wid);
  if (existsSync(worldDir)) rmSync(worldDir, { recursive: true, force: true });
  mkdirSync(join(worldDir, "config", "characters"), { recursive: true });
  mkdirSync(join(worldDir, "map"), { recursive: true });

  // ---- 逐格：背景 + walkgrid + TMJ ----
  const gridOf = {};
  let usedSharp = false;
  let missingArt = 0;
  let missingWalk = 0;

  for (let r = 0; r < gridRows; r++) {
    for (let c = 0; c < gridCols; c++) {
      const key = cellKey(r, c);
      const cellDir = join(worldDir, "map", key);
      mkdirSync(cellDir, { recursive: true });

      // walkgrid（copy 自 runDir/walk）
      const wgSrc = join(runDir, "walk", key, "05-walkable-grid.json");
      let wg;
      if (existsSync(wgSrc)) {
        wg = normalizeWalkGrid(readJSON(wgSrc));
      } else {
        // 缺失 → 全可走兜底（不阻断组装；上游应产出）。
        missingWalk++;
        wg = { gridWidth: GN, gridHeight: GN, tileSize: TILE, grid: Array.from({ length: GN }, () => new Array(GN).fill(0)) };
      }
      gridOf[key] = wg.grid;
      writeFileSync(
        join(cellDir, "05-walkable-grid.json"),
        JSON.stringify({ gridWidth: wg.gridWidth, gridHeight: wg.gridHeight, tileSize: wg.tileSize, grid: wg.grid }),
      );

      // 背景（取自 runDir/tiles）
      const artSrc = join(runDir, "tiles", `${key}.png`);
      const bgDest = join(cellDir, "06-background.png");
      if (existsSync(artSrc)) {
        const ok = await writeBackground(artSrc, bgDest);
        usedSharp = usedSharp || ok;
      } else {
        missingArt++;
        // 无美术 → 写 1×1 占位 PNG（保证 bundle 结构，客户端可回退）。
        writeFileSync(bgDest, PLACEHOLDER_PNG);
      }

      // TMJ collision（复用 fix-tmj-collision.mjs 写法）
      writeFileSync(join(cellDir, "06-final.tmj"), JSON.stringify(buildTmj(wg, "06-background.png")));
    }
  }

  // ---- 角色落格 ----
  const characters = assignCharacters(worldDesign, layout, gridOf);
  const charDir = join(worldDir, "config", "characters");
  const index = [];
  for (const { fileName, profile } of characters) {
    writeFileSync(join(charDir, fileName), JSON.stringify(profile, null, 1));
    index.push({ id: profile.id, name: profile.name, mapId: profile.mapId });
  }
  writeFileSync(join(charDir, "characters-index.json"), JSON.stringify(index, null, 1));

  // ---- world.json / scene.json ----
  const worldJson = buildWorldJson({ worldId: wid, worldDesign, layout, gridCols, gridRows, gridOf, characters });
  writeFileSync(join(worldDir, "config", "world.json"), JSON.stringify(worldJson, null, 1));
  writeFileSync(
    join(worldDir, "config", "scene.json"),
    JSON.stringify(
      {
        ...worldJson.scene,
        worldName: worldJson.worldName,
        worldDescription: worldJson.worldDescription,
        characterCount: characters.length,
      },
      null,
      2,
    ),
  );

  const mapCount = gridCols * gridRows;
  console.log(
    `[worldgen/build] ✓ 世界就绪 -> ${worldDir}\n` +
      `    格数=${mapCount}(${gridCols}×${gridRows}) 角色=${characters.length} ` +
      `sharp=${usedSharp}` +
      (missingArt ? ` 缺美术=${missingArt}` : "") +
      (missingWalk ? ` 缺walkgrid=${missingWalk}` : ""),
  );

  return { worldDir, worldId: wid, mapCount, characterCount: characters.length, usedSharp };
}

// 1×1 透明 PNG（离线占位，避免因缺美术而阻断组装）。
const PLACEHOLDER_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

// ---------- CLI ----------
const isMain = process.argv[1] && basename(process.argv[1]) === "build-world.mjs";
if (isMain) {
  const runDir = process.argv[2];
  const worldId = process.argv[3];
  if (!runDir) {
    console.error("用法: node generators/worldgen/build-world.mjs <runDir> [worldId]");
    process.exit(1);
  }
  runBuild({ runDir, worldId }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
