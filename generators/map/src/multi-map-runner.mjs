// generators/map/src/multi-map-runner.mjs
// WX-MAP-REQ-002 — 按 maps[] 逐图离线确定性合成地图资产（不调图像/视觉 API）。
//
// 真实出图走 step1-6（image + VLM，env 门控、不进 CI）。本模块是**离线确定性占位合成器**：
// 从设计直接合成自洽的 tmj + 背景 + walkable-grid + regions，供 CI / 多图穿行联调。
// 同输入 → 逐字节一致（无挂钟/随机；颜色由 mapId 的 FNV 哈希派生）。
// 门坐标（portal）由 solvePortals 确定性落到各图指定边的缺口中点（LLM 永不产坐标）。

import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import zlib from "node:zlib";
import { buildTMJ } from "./utils/tmj-builder.mjs";
import { writeVendorsJson } from "../../economy/src/vendor-generator.mjs";

// —— 内置确定性 PNG 编码（RGBA, filter 0, zlib deflate）——
// 不依赖 sharp/原生模块，root 与 generators 上下文均可用；同输入 → 同字节。
const CRC_TABLE = (() => {
  const table = new Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

export function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter type 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const TILE_SIZE = 16;
const GRID_W = 100;
const GRID_H = 64;
const PORTAL_GAP_TILES = 4; // 边缘门缺口宽度（格）

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// 由 mapId 派生一组确定性颜色（RGB）。
function paletteFor(mapId) {
  const h = fnv1a(mapId);
  const grass = [70 + (h & 31), 110 + ((h >> 5) & 31), 70 + ((h >> 10) & 31)];
  const floor = [180, 160, 120];
  const wall = [90, 60, 40];
  const border = [40, 40, 50];
  const region = [150, 170, 200];
  const element = [220, 180, 60];
  return { grass, floor, wall, border, region, element };
}

const SIDES = ["north", "south", "east", "west"];

function portalGapCells(side) {
  // 返回该边缺口覆盖的格集合（在边界环上凿开），以及门中心格（内侧一格，walkable）。
  const mid = side === "north" || side === "south" ? Math.floor(GRID_W / 2) : Math.floor(GRID_H / 2);
  const half = Math.floor(PORTAL_GAP_TILES / 2);
  const gap = [];
  for (let d = -half; d < half; d++) {
    if (side === "north") gap.push({ x: mid + d, y: 0 });
    else if (side === "south") gap.push({ x: mid + d, y: GRID_H - 1 });
    else if (side === "west") gap.push({ x: 0, y: mid + d });
    else gap.push({ x: GRID_W - 1, y: mid + d });
  }
  // 门中心格（边界内侧一格，确保可走可达）。
  let center;
  if (side === "north") center = { x: mid, y: 1 };
  else if (side === "south") center = { x: mid, y: GRID_H - 2 };
  else if (side === "west") center = { x: 1, y: mid };
  else center = { x: GRID_W - 2, y: mid };
  return { gap, center };
}

/**
 * 合成一张图的网格/区域/元素/门缺口。确定性。
 * @returns {{ gridWidth, gridHeight, tileSize, grid, regions, elements, worldSize, mainAreaPoints, portalCenters }}
 */
function synthOneMap(map, sidesUsed) {
  const grid = [];
  for (let y = 0; y < GRID_H; y++) {
    const row = [];
    for (let x = 0; x < GRID_W; x++) {
      const isBorder = x === 0 || y === 0 || x === GRID_W - 1 || y === GRID_H - 1;
      row.push(isBorder ? 1 : 0);
    }
    grid.push(row);
  }

  // 凿开本图用到的边缘门缺口（变为可走）。
  const portalCenters = {};
  for (const side of sidesUsed) {
    const { gap, center } = portalGapCells(side);
    for (const c of gap) {
      if (c.x >= 0 && c.y >= 0 && c.x < GRID_W && c.y < GRID_H) grid[c.y][c.x] = 0;
    }
    grid[center.y][center.x] = 0;
    portalCenters[side] = center;
  }

  // 可进入 region → 矩形建筑：四壁(1) + 南侧门缺口 + 内部地板(0)。装饰/户外 region → 仅标注区域，不阻挡。
  const regions = [];
  const enterableRegions = (map.regions || []).filter((r) => r.enterable);
  const otherRegions = (map.regions || []).filter((r) => !r.enterable);
  const bw = 14;
  const bh = 10;
  enterableRegions.forEach((r, i) => {
    const cols = 4;
    const gx = 6 + (i % cols) * (bw + 4);
    const gy = 6 + Math.floor(i / cols) * (bh + 4);
    if (gx + bw >= GRID_W - 1 || gy + bh >= GRID_H - 1) return; // 越界则跳过墙体（仍登记区域框）
    for (let y = gy; y < gy + bh; y++) {
      for (let x = gx; x < gx + bw; x++) {
        const onWall = y === gy || y === gy + bh - 1 || x === gx || x === gx + bw - 1;
        grid[y][x] = onWall ? 1 : 0;
      }
    }
    // 南墙门缺口（2 格）。
    const doorX = gx + Math.floor(bw / 2);
    grid[gy + bh - 1][doorX] = 0;
    grid[gy + bh - 1][doorX - 1] = 0;
    regions.push({
      id: r.id,
      name: r.name,
      description: r.description || "",
      type: r.type || "building",
      topLeft: { x: gx * TILE_SIZE, y: gy * TILE_SIZE },
      bottomRight: { x: (gx + bw) * TILE_SIZE, y: (gy + bh) * TILE_SIZE },
      actions: (r.interactions || []).map((it) => it.id),
      adjacentRegions: ["main_area"],
    });
  });
  otherRegions.forEach((r, i) => {
    const gx = 6 + (i % 3) * 20;
    const gy = GRID_H - 18;
    regions.push({
      id: r.id,
      name: r.name,
      description: r.description || "",
      type: r.type || "outdoor",
      topLeft: { x: gx * TILE_SIZE, y: gy * TILE_SIZE },
      bottomRight: { x: (gx + 14) * TILE_SIZE, y: (gy + 8) * TILE_SIZE },
      actions: (r.interactions || []).map((it) => it.id),
      adjacentRegions: ["main_area"],
    });
  });

  // 可交互元素 → objectgroup 标记（2x2 格），落在可走中带，不阻挡。
  const elements = (map.interactiveElements || []).map((el, i) => {
    const gx = 10 + (i * 12) % (GRID_W - 20);
    const gy = Math.floor(GRID_H / 2);
    return {
      id: el.id,
      name: el.name,
      topLeft: { x: gx * TILE_SIZE, y: gy * TILE_SIZE },
      bottomRight: { x: (gx + 2) * TILE_SIZE, y: (gy + 2) * TILE_SIZE },
      suggestedInteractions: (el.interactions || []).map((it) => it.id),
    };
  });

  // main_area 导航点：可走内部按 12x8 间隔取点（确定性）。
  const mainAreaPoints = [];
  const stepX = 12;
  const stepY = 10;
  let pIdx = 0;
  for (let y = stepY; y < GRID_H - stepY + 1; y += stepY) {
    for (let x = stepX; x < GRID_W - stepX + 1; x += stepX) {
      if (grid[y][x] !== 0) continue;
      mainAreaPoints.push({
        id: `point_${pIdx++}`,
        name: `point_${pIdx}`,
        x: x * TILE_SIZE + TILE_SIZE / 2,
        y: y * TILE_SIZE + TILE_SIZE / 2,
        adjacentPointIds: [],
      });
    }
  }

  return {
    gridWidth: GRID_W,
    gridHeight: GRID_H,
    tileSize: TILE_SIZE,
    grid,
    regions,
    elements,
    worldSize: {
      width: GRID_W * TILE_SIZE,
      height: GRID_H * TILE_SIZE,
      tileSize: TILE_SIZE,
      gridWidth: GRID_W,
      gridHeight: GRID_H,
    },
    mainAreaPoints,
    portalCenters,
  };
}

// 从合成网格 + 区域/元素，画一张与碰撞同源的确定性背景图（raw RGBA → PNG）。
function renderBackground(synth, mapId) {
  const { gridWidth, gridHeight, tileSize, grid, regions, elements } = synth;
  const W = gridWidth * tileSize;
  const H = gridHeight * tileSize;
  const pal = paletteFor(mapId);
  const buf = Buffer.alloc(W * H * 4);

  const setPx = (px, py, rgb) => {
    const o = (py * W + px) * 4;
    buf[o] = rgb[0];
    buf[o + 1] = rgb[1];
    buf[o + 2] = rgb[2];
    buf[o + 3] = 255;
  };
  const fillTile = (gx, gy, rgb) => {
    for (let yy = 0; yy < tileSize; yy++) {
      for (let xx = 0; xx < tileSize; xx++) setPx(gx * tileSize + xx, gy * tileSize + yy, rgb);
    }
  };

  for (let gy = 0; gy < gridHeight; gy++) {
    for (let gx = 0; gx < gridWidth; gx++) {
      const blocked = grid[gy][gx] === 1;
      const isBorder = gx === 0 || gy === 0 || gx === gridWidth - 1 || gy === gridHeight - 1;
      fillTile(gx, gy, isBorder ? pal.border : blocked ? pal.wall : pal.grass);
    }
  }
  // region 地板着色（区域框内、可走处）。
  for (const r of regions) {
    const x0 = Math.floor(r.topLeft.x / tileSize);
    const y0 = Math.floor(r.topLeft.y / tileSize);
    const x1 = Math.floor(r.bottomRight.x / tileSize);
    const y1 = Math.floor(r.bottomRight.y / tileSize);
    for (let gy = y0; gy < y1; gy++) {
      for (let gx = x0; gx < x1; gx++) {
        if (gx <= 0 || gy <= 0 || gx >= gridWidth - 1 || gy >= gridHeight - 1) continue;
        if (grid[gy][gx] === 0) fillTile(gx, gy, pal.floor);
      }
    }
  }
  // 元素标记。
  for (const el of elements) {
    const x0 = Math.floor(el.topLeft.x / tileSize);
    const y0 = Math.floor(el.topLeft.y / tileSize);
    fillTile(x0, y0, pal.element);
  }

  return encodePng(W, H, buf);
}

/** 为每条连接边确定性落 portal 坐标（各图指定边缺口中心格的像素中点）。 */
export function solvePortals(synthById, mapGraph) {
  return mapGraph.map((edge) => {
    const out = { ...edge };
    const fromSynth = synthById.get(edge.fromMapId);
    const toSynth = synthById.get(edge.toMapId);
    if (fromSynth && edge.fromSide && fromSynth.portalCenters[edge.fromSide]) {
      const c = fromSynth.portalCenters[edge.fromSide];
      out.fromPortal = { x: c.x * TILE_SIZE + TILE_SIZE / 2, y: c.y * TILE_SIZE + TILE_SIZE / 2 };
    }
    if (toSynth && edge.toSide && toSynth.portalCenters[edge.toSide]) {
      const c = toSynth.portalCenters[edge.toSide];
      out.toPortal = { x: c.x * TILE_SIZE + TILE_SIZE / 2, y: c.y * TILE_SIZE + TILE_SIZE / 2 };
    }
    return out;
  });
}

function gridToWalkableJson(synth) {
  return {
    gridWidth: synth.gridWidth,
    gridHeight: synth.gridHeight,
    tileSize: synth.tileSize,
    grid: synth.grid,
  };
}

/**
 * 离线生成所有地图资产到 outBaseDir/map/<mapId>/。
 * @returns {{ maps: Array, mapGraph: Array }} 富化后的 maps（含 worldSize/mainAreaPoints/locations/assets）+ 带 portal 的 mapGraph
 */
export async function generateMultiMapAssets(design, outBaseDir) {
  const maps = Array.isArray(design.maps) ? design.maps : [];
  const mapGraph = Array.isArray(design.mapGraph) ? design.mapGraph : [];

  // 每图用到的边（决定要凿哪些缺口）。
  const sidesByMap = new Map();
  for (const m of maps) sidesByMap.set(m.id, new Set());
  for (const e of mapGraph) {
    if (e.fromSide && sidesByMap.has(e.fromMapId)) sidesByMap.get(e.fromMapId).add(e.fromSide);
    if (e.toSide && sidesByMap.has(e.toMapId)) sidesByMap.get(e.toMapId).add(e.toSide);
  }

  const synthById = new Map();
  const enrichedMaps = [];

  for (const map of maps) {
    const sides = [...(sidesByMap.get(map.id) || [])].filter((s) => SIDES.includes(s));
    const synth = synthOneMap(map, sides);
    synthById.set(map.id, synth);

    const mapDir = join(outBaseDir, "map", map.id);
    mkdirSync(mapDir, { recursive: true });

    const tmj = buildTMJ({
      gridWidth: synth.gridWidth,
      gridHeight: synth.gridHeight,
      tileSize: synth.tileSize,
      collisionGrid: synth.grid,
      regions: synth.regions,
      interactiveObjects: synth.elements,
      backgroundImage: "06-background.png",
    });
    writeFileSync(join(mapDir, "06-final.tmj"), JSON.stringify(tmj, null, 2));

    const bg = await renderBackground(synth, map.id);
    writeFileSync(join(mapDir, "06-background.png"), bg);

    writeFileSync(join(mapDir, "05-walkable-grid.json"), JSON.stringify(gridToWalkableJson(synth), null, 2));

    writeFileSync(
      join(mapDir, "metadata.json"),
      JSON.stringify(
        { mapId: map.id, name: map.name, gridWidth: synth.gridWidth, gridHeight: synth.gridHeight, tileSize: synth.tileSize, offline: true },
        null,
        2,
      ),
    );

    // 该图 locations：main_area + 各 region。
    const locations = [
      {
        id: "main_area",
        name: map.name || "主区域",
        description: map.mapDescription || "",
        adjacentLocations: (map.regions || []).map((r) => r.id),
        objects: [],
      },
      ...(map.regions || []).map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description || "",
        adjacentLocations: ["main_area"],
        objects: [],
      })),
    ];

    enrichedMaps.push({
      id: map.id,
      name: map.name,
      mapDescription: map.mapDescription || "",
      locations,
      mainAreaPoints: synth.mainAreaPoints,
      worldSize: synth.worldSize,
      assets: {
        tmj: `map/${map.id}/06-final.tmj`,
        background: `map/${map.id}/06-background.png`,
        walkableGrid: `map/${map.id}/05-walkable-grid.json`,
      },
      characters: map.characters || [],
    });
  }

  return { maps: enrichedMaps, mapGraph: solvePortals(synthById, mapGraph) };
}

function slugId(mapId, index) {
  return `npc_${mapId}_${index}`;
}

/**
 * 写出**完整可玩的离线多图世界 bundle** 到 outDir：
 *   map/<mapId>/*  +  config/world.json(maps[]+mapGraph)  +  config/scene.json  +  config/characters/*.json
 * 角色带 map_id 与 startPosition.locationId（锚定区域则落该区域，否则 main_area）。确定性、无 API。
 */
export async function writeMultiMapWorld(design, outDir) {
  const { maps, mapGraph } = await generateMultiMapAssets(design, outDir);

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
    maps: maps.map((m) => ({
      id: m.id,
      name: m.name,
      locations: m.locations,
      mainAreaPoints: m.mainAreaPoints,
      worldSize: m.worldSize,
      assets: m.assets,
    })),
    mapGraph,
    metadata: { offline: true, multiMap: true },
    originalPrompt: design.originalPrompt ?? "",
  };

  const configDir = join(outDir, "config");
  mkdirSync(configDir, { recursive: true });
  writeFileSync(join(configDir, "world.json"), JSON.stringify(worldConfig, null, 2));
  writeFileSync(join(configDir, "scene.json"), JSON.stringify({ ...scene, worldName: design.worldName, worldDescription: design.worldDescription ?? "", characterCount: maps.reduce((n, m) => n + m.characters.length, 0) }, null, 2));

  const charactersDir = join(configDir, "characters");
  mkdirSync(charactersDir, { recursive: true });
  const characterIndex = [];
  for (const m of maps) {
    (m.characters || []).forEach((c, i) => {
      const id = slugId(m.id, i);
      const locationId = c.anchor?.type === "region" ? c.anchor.targetId : "main_area";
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
        initialMemories: Array.isArray(c.initialMemories) ? c.initialMemories : [],
        ...(c.anchor ? { anchor: c.anchor } : {}),
        startPosition: { locationId },
        mapId: m.id,
      };
      writeFileSync(join(charactersDir, `${id}.json`), JSON.stringify(profile, null, 2));
      characterIndex.push({ id, name: c.name, mapId: m.id });
    });
  }
  writeFileSync(join(charactersDir, "..", "characters-index.json"), JSON.stringify(characterIndex, null, 2));

  // Phase 3：附加 vendors.json（确定性，按各 NPC 职业生成）。
  writeVendorsJson(outDir);

  return { worldConfig, maps, mapGraph, characterIndex };
}
