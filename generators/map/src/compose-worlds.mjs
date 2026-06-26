// generators/map/src/compose-worlds.mjs
// 复用既有「示例世界」组装成一个多图世界（真实烘焙地图 + 真实角色精灵，无需任何 API）。
// 每张图 = 一个示例世界的地图 + 暂保留 1 个角色（startPosition=main_area 优先）。
// 边缘门 portal 落到各图所选边的最近可走格（沿边扫描 + 向内回退）。

import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, rmSync, copyFileSync, existsSync } from "fs";
import { join, dirname, resolve } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../../..");

function readJSON(p) {
  return JSON.parse(readFileSync(p, "utf-8"));
}

function copyDir(src, dst) {
  mkdirSync(dst, { recursive: true });
  for (const entry of readdirSync(src)) {
    const s = join(src, entry);
    const d = join(dst, entry);
    if (statSync(s).isDirectory()) copyDir(s, d);
    else copyFileSync(s, d);
  }
}

// grid[y][x]===0 可走。沿指定边的中点向图内扫描，返回首个可走格的像素中心。
function portalOnSide(grid, gw, gh, tile, side) {
  const midX = Math.floor(gw / 2);
  const midY = Math.floor(gh / 2);
  const walk = (gx, gy) => gx >= 0 && gy >= 0 && gx < gw && gy < gh && grid[gy]?.[gx] === 0;
  let cell = null;
  const maxScan = Math.max(gw, gh);
  for (let k = 0; k < maxScan && !cell; k++) {
    if (side === "north" && walk(midX, k)) cell = { gx: midX, gy: k };
    else if (side === "south" && walk(midX, gh - 1 - k)) cell = { gx: midX, gy: gh - 1 - k };
    else if (side === "west" && walk(k, midY)) cell = { gx: k, gy: midY };
    else if (side === "east" && walk(gw - 1 - k, midY)) cell = { gx: gw - 1 - k, gy: midY };
  }
  if (!cell) cell = { gx: midX, gy: midY }; // 兜底：图心
  return { x: cell.gx * tile + Math.floor(tile / 2), y: cell.gy * tile + Math.floor(tile / 2) };
}

function pickOneCharacter(srcDir) {
  const dir = join(srcDir, "config", "characters");
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  const profiles = files.map((f) => readJSON(join(dir, f)));
  const mainArea = profiles.find((p) => p.startPosition === "main_area");
  return mainArea ?? profiles[0];
}

/**
 * @param sources [{ srcDir, mapId, name, side }]
 * @param edges   [{ from, to, fromSide, toSide, name, backName }]
 */
export function composeWorlds(sources, edges, outDir) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const configDir = join(outDir, "config");
  const charactersCfgDir = join(configDir, "characters");
  const spritesDir = join(outDir, "characters");
  mkdirSync(charactersCfgDir, { recursive: true });
  mkdirSync(spritesDir, { recursive: true });

  const enriched = [];
  let worldLevel = null;

  for (const s of sources) {
    const cfg = readJSON(join(s.srcDir, "config", "world.json"));
    if (!worldLevel) worldLevel = cfg;

    copyDir(join(s.srcDir, "map"), join(outDir, "map", s.mapId));

    const wg = readJSON(join(s.srcDir, "map", "05-walkable-grid.json"));
    const ws = cfg.worldSize;

    const prof = pickOneCharacter(s.srcDir);
    prof.mapId = s.mapId;
    writeFileSync(join(charactersCfgDir, `${prof.id}.json`), JSON.stringify(prof, null, 2));
    const spriteSrc = join(s.srcDir, "characters", prof.id);
    if (existsSync(spriteSrc)) copyDir(spriteSrc, join(spritesDir, prof.id));

    enriched.push({
      id: s.mapId,
      name: s.name || cfg.worldName,
      locations: cfg.locations,
      mainAreaPoints: cfg.mainAreaPoints,
      worldSize: ws,
      assets: {
        tmj: `map/${s.mapId}/06-final.tmj`,
        background: `map/${s.mapId}/06-background.png`,
        walkableGrid: `map/${s.mapId}/05-walkable-grid.json`,
      },
      _wg: wg,
      _ws: ws,
      _char: prof.name,
    });
  }

  const byId = new Map(enriched.map((m) => [m.id, m]));
  const mapGraph = [];
  for (const e of edges) {
    const f = byId.get(e.from);
    const t = byId.get(e.to);
    const fromPortal = portalOnSide(f._wg.grid, f._wg.gridWidth, f._wg.gridHeight, f._ws.tileSize, e.fromSide);
    const toPortal = portalOnSide(t._wg.grid, t._wg.gridWidth, t._wg.gridHeight, t._ws.tileSize, e.toSide);
    mapGraph.push({ fromMapId: e.from, toMapId: e.to, fromSide: e.fromSide, toSide: e.toSide, name: e.name, fromPortal, toPortal });
    mapGraph.push({ fromMapId: e.to, toMapId: e.from, fromSide: e.toSide, toSide: e.fromSide, name: e.backName || e.name, fromPortal: toPortal, toPortal: fromPortal });
  }

  const maps = enriched.map(({ _wg, _ws, _char, ...m }) => m);
  const scene = worldLevel.scene;
  const world = {
    worldName: "双城穿行（复用示例世界）",
    worldDescription: "复用两个示例世界组成的双图世界：各保留一个角色，可经世界地图/边缘门穿行。",
    worldSocialContext: worldLevel.worldSocialContext || "",
    contentLanguage: worldLevel.contentLanguage || "zh",
    scene,
    worldActions: worldLevel.worldActions || [],
    maps,
    mapGraph,
    metadata: { composed: true, multiMap: true, reusedExampleWorlds: sources.map((s) => s.srcDir) },
    originalPrompt: "复用示例世界组双图",
  };
  writeFileSync(join(configDir, "world.json"), JSON.stringify(world, null, 2));
  writeFileSync(
    join(configDir, "scene.json"),
    JSON.stringify({ ...scene, worldName: world.worldName, worldDescription: world.worldDescription, characterCount: sources.length }, null, 2),
  );

  return { maps: enriched.map((m) => ({ id: m.id, name: m.name, char: m._char })), mapGraph };
}

// CLI：组合两个内置示例世界。
const A = join(ROOT, "library/worlds/world_2026-04-19T08-31-24"); // 汴京夜肆
const B = join(ROOT, "library/worlds/world_2026-04-19T17-12-41"); // Post-Victory Pixel Hamlet
const OUT = join(ROOT, "output/worlds/world-combined");

const result = composeWorlds(
  [
    { srcDir: A, mapId: "bianjing", name: "汴京夜肆", side: "east" },
    { srcDir: B, mapId: "hamlet", name: "Post-Victory Pixel Hamlet", side: "west" },
  ],
  [{ from: "bianjing", to: "hamlet", fromSide: "east", toSide: "west", name: "城东出口 → 村落", backName: "村口 → 汴京" }],
  OUT,
);
console.log("composed:", JSON.stringify(result, null, 2));
console.log("output:", OUT);
