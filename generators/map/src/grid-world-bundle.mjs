// generators/map/src/grid-world-bundle.mjs
// WX-MAP-REQ-014 — 九宫格 → 可玩多图 bundle 桥（分块 + 传送门，所见即所走）。
//
// 每格 → 一张独立小地图（用本格 64×64 typed 网格导出的碰撞 + 同源程序化背景）；
// connects 的每条【双向】邻接 → mapGraph 一对方向相反的有向边；传送口落在各边可走中点。
// 产出与 multi-map-runner.writeMultiMapWorld 同形的 bundle，可直接进 WorldX 游玩。
// 红线：纯确定性（坐标种子；同 design → 同字节）；LLM 不产坐标；互动 anchor 仅作 bundle 元数据，不裁定语义。

import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { buildGridLayout, PALETTE, WALKABLE, T } from "./grid-world.mjs";
import { buildTMJ } from "./utils/tmj-builder.mjs";
import { encodePng } from "./multi-map-runner.mjs";

const TILE = 16; // 每格 tile 像素
const DIR2SIDE = { N: "north", S: "south", E: "east", W: "west" };
const OPP = { N: "S", S: "N", E: "W", W: "E" };
const ADJ = { N: [-1, 0], S: [1, 0], W: [0, -1], E: [0, 1] };

const cellMapId = (r, c) => `cell_${r}_${c}`;

// 传送口落点：各边内侧一格（位于刻好的主路上 → 必可走）。返回局部格坐标。
function portalCell(dir, blk) {
  const H = blk >> 1;
  return dir === "N" ? { x: H, y: 1 } : dir === "S" ? { x: H, y: blk - 2 }
    : dir === "W" ? { x: 1, y: H } : { x: blk - 2, y: H };
}
const portalPx = (dir, blk) => { const c = portalCell(dir, blk); return { x: c.x * TILE + TILE / 2, y: c.y * TILE + TILE / 2 }; };

/**
 * 九宫格 design → { maps, mapGraph }。纯确定性（不写盘）。
 * map 额外携带 subGrid/subColl/plan（供 writeGridWorld 渲染），world.json 只取 id/name/locations/mainAreaPoints/worldSize/assets。
 */
export function buildGridMapDesign(design, opts = {}) {
  const L = buildGridLayout(design, opts);
  const blk = L.blk;
  const W = blk * TILE;
  const byPos = new Map(L.cells.map((c) => [`${c.row},${c.col}`, c]));

  const maps = L.cells.map((cell) => {
    const ox = cell.col * blk, oy = cell.row * blk;
    const subGrid = [], subColl = [];
    for (let y = 0; y < blk; y++) {
      const gr = new Array(blk), cr = new Array(blk);
      for (let x = 0; x < blk; x++) { const v = L.grid[oy + y][ox + x]; gr[x] = v; cr[x] = WALKABLE.has(v) ? 0 : 1; }
      subGrid.push(gr); subColl.push(cr);
    }
    const id = cellMapId(cell.row, cell.col);
    const plan = L.plans.find((p) => p.row === cell.row && p.col === cell.col) || { items: [], anchors: [] };

    // 导航点：可走格按 10×10 间隔取（确定性）。
    const mainAreaPoints = [];
    let pIdx = 0;
    for (let y = 8; y < blk - 8; y += 10) for (let x = 8; x < blk - 8; x += 10) {
      if (subColl[y][x] !== 0) continue;
      mainAreaPoints.push({ id: `point_${pIdx}`, name: `point_${pIdx}`, x: x * TILE + TILE / 2, y: y * TILE + TILE / 2, adjacentPointIds: [] });
      pIdx++;
    }

    // 建筑 → 可进入 region；摊位/亭榭 → 互动元素（仅元数据，不裁定语义）。
    const regions = plan.items.filter((it) => it.kind === "building").map((it, i) => ({
      id: `${id}_b${i}`, name: `${cell.area || "院"}·屋${i + 1}`, description: "", type: "building",
      topLeft: { x: it.x * TILE, y: it.y * TILE }, bottomRight: { x: (it.x + it.w) * TILE, y: (it.y + it.h) * TILE }, interactions: [],
    }));
    const elName = (k) => k === "stall" ? "摊位" : k === "landmark" ? "地标" : "亭榭";
    const elements = plan.items.filter((it) => it.kind === "stall" || it.kind === "structure" || it.kind === "landmark").map((it, i) => ({
      id: `${id}_e${i}`, name: elName(it.kind),
      topLeft: { x: it.x * TILE, y: it.y * TILE }, bottomRight: { x: (it.x + it.w) * TILE, y: (it.y + it.h) * TILE }, interactions: [],
    }));
    // 互动锚点（运行时系统用；NPC 不烘焙进背景，由服务端按锚点生成/触发）。仅元数据，不裁定语义。
    const interactionAnchors = (plan.interactionAnchors || []).map((a) => ({ id: a.id, type: a.type, targetId: a.targetId, x: a.x * TILE + TILE / 2, y: a.y * TILE + TILE / 2 }));

    const locations = [
      { id: "main_area", name: cell.area || id, description: cell.summary || "", adjacentLocations: regions.map((r) => r.id), objects: [] },
      ...regions.map((r) => ({ id: r.id, name: r.name, description: "", adjacentLocations: ["main_area"], objects: [] })),
    ];

    return {
      id, name: cell.area || id, kind: cell.kind, row: cell.row, col: cell.col,
      blk, tile: TILE, subGrid, subColl, regions, elements, interactionAnchors, locations, mainAreaPoints,
      worldSize: { width: W, height: W, tileSize: TILE, gridWidth: blk, gridHeight: blk },
      assets: { tmj: `map/${id}/06-final.tmj`, background: `map/${id}/06-background.png`, walkableGrid: `map/${id}/05-walkable-grid.json` },
    };
  });

  // mapGraph：仅当相邻两格【双方互相声明】才成边；每条无向邻接产一对方向相反的有向边。
  const mapGraph = [];
  for (const c of L.cells) {
    for (const d of (c.connects || [])) {
      const off = ADJ[d];
      if (!off) continue;
      const nb = byPos.get(`${c.row + off[0]},${c.col + off[1]}`);
      if (!nb || !(nb.connects || []).includes(OPP[d])) continue; // 单向声明不成边
      mapGraph.push({
        fromMapId: cellMapId(c.row, c.col), toMapId: cellMapId(nb.row, nb.col),
        fromSide: DIR2SIDE[d], toSide: DIR2SIDE[OPP[d]],
        fromPortal: portalPx(d, blk), toPortal: portalPx(OPP[d], blk),
      });
    }
  }

  return { maps, mapGraph };
}

// 由本格 subGrid 渲染同源程序化背景（所见即所走）。
function renderCellBackground(subGrid, blk) {
  const W = blk * TILE;
  const buf = Buffer.alloc(W * W * 4);
  for (let gy = 0; gy < blk; gy++) for (let gx = 0; gx < blk; gx++) {
    const c = PALETTE[subGrid[gy][gx]] || [255, 0, 255];
    for (let dy = 0; dy < TILE; dy++) for (let dx = 0; dx < TILE; dx++) {
      const i = ((gy * TILE + dy) * W + (gx * TILE + dx)) * 4;
      buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = 255;
    }
  }
  return encodePng(W, W, buf);
}

// 共享：把 maps 落盘 + 写 config（writeGridWorld / writeGlobalWorld 复用，输出同形）。
function emitWorldBundle(maps, mapGraph, design, outDir, metaExtra = {}) {
  for (const m of maps) {
    const mapDir = join(outDir, "map", m.id);
    mkdirSync(mapDir, { recursive: true });
    const tmj = buildTMJ({
      gridWidth: m.blk, gridHeight: m.blk, tileSize: TILE,
      collisionGrid: m.subColl, regions: m.regions, interactiveObjects: m.elements, backgroundImage: "06-background.png",
    });
    writeFileSync(join(mapDir, "06-final.tmj"), JSON.stringify(tmj, null, 2));
    writeFileSync(join(mapDir, "06-background.png"), renderCellBackground(m.subGrid, m.blk));
    writeFileSync(join(mapDir, "05-walkable-grid.json"), JSON.stringify({ gridWidth: m.blk, gridHeight: m.blk, tileSize: TILE, grid: m.subColl }, null, 2));
  }

  const scene = {
    sceneType: design.sceneType ?? "open",
    startTime: design.timeConfig?.startTime ?? "08:00",
    tickDurationMinutes: design.timeConfig?.tickDurationMinutes ?? 15,
    maxTicks: design.timeConfig?.maxTicks ?? null,
    displayFormat: design.timeConfig?.displayFormat ?? "modern",
    description: design.worldDescription ?? "",
    multiDay: design.multiDay ?? { enabled: false, endOfDayText: "", newDayText: "", nextDayStartTime: design.timeConfig?.startTime ?? "08:00" },
  };

  const worldConfig = {
    worldName: design.worldName ?? "九宫格世界",
    worldDescription: design.worldDescription ?? "",
    worldSocialContext: design.worldSocialContext ?? "",
    contentLanguage: design.contentLanguage ?? "zh",
    scene,
    worldActions: design.worldActions ?? [],
    maps: maps.map((m) => ({ id: m.id, name: m.name, locations: m.locations, mainAreaPoints: m.mainAreaPoints, worldSize: m.worldSize, assets: m.assets, interactionAnchors: m.interactionAnchors })),
    mapGraph,
    metadata: { offline: true, multiMap: true, grid: true, paletteHint: design.paletteHint ?? "", ...metaExtra },
    originalPrompt: design.originalPrompt ?? "",
  };

  const configDir = join(outDir, "config");
  mkdirSync(configDir, { recursive: true });
  writeFileSync(join(configDir, "world.json"), JSON.stringify(worldConfig, null, 2));
  writeFileSync(join(configDir, "scene.json"), JSON.stringify({ ...scene, worldName: worldConfig.worldName, worldDescription: worldConfig.worldDescription, characterCount: 0 }, null, 2));
  mkdirSync(join(configDir, "characters"), { recursive: true });
  writeFileSync(join(configDir, "characters", "characters-index.json"), JSON.stringify([], null, 2));

  return worldConfig;
}

/**
 * 写出**完整可玩的离线多图 bundle**（与 writeMultiMapWorld 同形）到 outDir。确定性、无 API。
 * @returns {{ worldConfig, maps, mapGraph }}
 */
export function writeGridWorld(design, outDir, opts = {}) {
  // 实际可玩 bundle 默认富集模式（大建筑/切顶内饰/摊位）；调用方可 opts.rich=false 退回 legacy。
  const { maps, mapGraph } = buildGridMapDesign(design, { rich: true, ...opts });
  const worldConfig = emitWorldBundle(maps, mapGraph, design, outDir);
  return { worldConfig, maps, mapGraph };
}

// —— 全局 Blueprint → 可玩多图 bundle（WX-MAP-REQ-016）。切片 + 由「道路穿越边界」派生 portal（非边中点）。——
const portalPxLocal = (cell) => ({ x: cell.x * TILE + TILE / 2, y: cell.y * TILE + TILE / 2 });

/**
 * 全局 blueprint → { maps, mapGraph }。纯确定性（不写盘）。
 * 与 buildGridMapDesign 同形的 maps；mapGraph 由 blueprint.portals 直接产（显式 fromPortal/toPortal，
 * 支持选择性邻接 + 同一边界多门，绕开 multi-map-runner 的「每边单槽」限制）。
 */
export function buildGlobalMapDesign(blueprint) {
  const { n, blk, grid, tiles, portals } = blueprint;
  const W = blk * TILE;

  const maps = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const tile = tiles[r][c];
    const ox = c * blk, oy = r * blk;
    const subGrid = [], subColl = [];
    for (let y = 0; y < blk; y++) {
      const gr = new Array(blk), cr = new Array(blk);
      for (let x = 0; x < blk; x++) { const v = grid[oy + y][ox + x]; gr[x] = v; cr[x] = WALKABLE.has(v) ? 0 : 1; }
      subGrid.push(gr); subColl.push(cr);
    }
    const id = cellMapId(r, c);

    // 导航/落地点优先取"已设计连通网络"格（路/桥/地板/摊位/锚点），避免落在被林木围住的孤立草地兜里。
    const NET = new Set([T.ROAD, T.BRIDGE, T.FLOOR, T.STALL, T.ANCHOR]);
    const mainAreaPoints = [];
    let pIdx = 0;
    const collectPoints = (accept) => {
      for (let y = 8; y < blk - 8; y += 10) for (let x = 8; x < blk - 8; x += 10) {
        if (subColl[y][x] !== 0 || !accept(x, y)) continue;
        mainAreaPoints.push({ id: `point_${pIdx}`, name: `point_${pIdx}`, x: x * TILE + TILE / 2, y: y * TILE + TILE / 2, adjacentPointIds: [] });
        pIdx++;
      }
    };
    collectPoints((x, y) => NET.has(subGrid[y][x]));
    if (mainAreaPoints.length === 0) collectPoints(() => true); // 兜底：无网络格则退回任意可走格

    const items = tile.items || [];
    // 可进入 region：单栋建筑 + 大院落（compound）皆算（贾府大宅模式下院落是主体）。
    const regions = items.filter((it) => it.kind === "building" || it.kind === "compound").map((it, i) => ({
      id: `${id}_b${i}`, name: it.kind === "compound" ? (tile.area || "院落") : `${tile.area || "区"}·屋${i + 1}`, description: "", type: "building",
      topLeft: { x: it.x * TILE, y: it.y * TILE }, bottomRight: { x: (it.x + it.w) * TILE, y: (it.y + it.h) * TILE }, interactions: [],
    }));
    const elName = (k) => k === "stall" ? "摊位" : k === "landmark" ? "地标" : "亭榭";
    const elements = items.filter((it) => it.kind === "stall" || it.kind === "structure" || it.kind === "landmark").map((it, i) => ({
      id: `${id}_e${i}`, name: elName(it.kind),
      topLeft: { x: it.x * TILE, y: it.y * TILE }, bottomRight: { x: (it.x + it.w) * TILE, y: (it.y + it.h) * TILE }, interactions: [],
    }));
    const interactionAnchors = (tile.anchors || []).map((a) => ({ id: a.id, type: a.type, x: a.x * TILE + TILE / 2, y: a.y * TILE + TILE / 2 }));

    const locations = [
      { id: "main_area", name: tile.area || id, description: "", adjacentLocations: regions.map((rg) => rg.id), objects: [] },
      ...regions.map((rg) => ({ id: rg.id, name: rg.name, description: "", adjacentLocations: ["main_area"], objects: [] })),
    ];

    maps.push({
      id, name: tile.area || id, kind: tile.kind, row: r, col: c,
      blk, tile: TILE, subGrid, subColl, regions, elements, interactionAnchors, locations, mainAreaPoints,
      worldSize: { width: W, height: W, tileSize: TILE, gridWidth: blk, gridHeight: blk },
      assets: { tmj: `map/${id}/06-final.tmj`, background: `map/${id}/06-background.png`, walkableGrid: `map/${id}/05-walkable-grid.json` },
    });
  }

  // mapGraph：每个道路穿越段 → 一对方向相反的有向边（显式 portal）。同一边界多段 → 多对边（多门）。
  const mapGraph = [];
  for (const p of portals) {
    const aId = cellMapId(p.aRow, p.aCol), bId = cellMapId(p.bRow, p.bCol);
    mapGraph.push({ fromMapId: aId, toMapId: bId, fromSide: p.aSide, toSide: p.bSide, fromPortal: portalPxLocal(p.aLocal), toPortal: portalPxLocal(p.bLocal) });
    mapGraph.push({ fromMapId: bId, toMapId: aId, fromSide: p.bSide, toSide: p.aSide, fromPortal: portalPxLocal(p.bLocal), toPortal: portalPxLocal(p.aLocal) });
  }

  return { maps, mapGraph };
}

/**
 * 全局 blueprint → 完整可玩 bundle（与 writeMultiMapWorld 同形）。确定性、无 API。
 * @returns {{ worldConfig, maps, mapGraph }}
 */
export function writeGlobalWorld(blueprint, outDir) {
  const { maps, mapGraph } = buildGlobalMapDesign(blueprint);
  const designLike = {
    worldName: blueprint.worldName, worldDescription: blueprint.originalPrompt || "",
    paletteHint: blueprint.paletteHint || "", originalPrompt: blueprint.originalPrompt || "",
    contentLanguage: blueprint.contentLanguage || "zh",
  };
  const worldConfig = emitWorldBundle(maps, mapGraph, designLike, outDir, { global: true });
  return { worldConfig, maps, mapGraph };
}
