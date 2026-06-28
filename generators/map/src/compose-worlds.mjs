// generators/map/src/compose-worlds.mjs
// 复用既有「示例世界」组装成一个多图世界（真实烘焙地图 + 真实角色精灵，无需任何 API）。
// 每张图 = 一个示例世界的地图 + 暂保留 1 个角色（startPosition=main_area 优先）。
// 边缘门 portal 落到各图所选边的最近可走格（沿边扫描 + 向内回退）。

import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, rmSync, copyFileSync, existsSync } from "fs";
import { join, dirname, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { writeVendorsJson } from "../../economy/src/vendor-generator.mjs";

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

// grid[y][x]===0 可走。返回该图最大连通可走块的格集合（"gx,gy" 键）。确定性 BFS。
export function largestWalkableComponent(grid, gw, gh) {
  const key = (x, y) => `${x},${y}`;
  const walk = (x, y) => x >= 0 && y >= 0 && x < gw && y < gh && grid[y]?.[x] === 0;
  const visited = new Set();
  let best = new Set();
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      if (!walk(x, y) || visited.has(key(x, y))) continue;
      const comp = new Set();
      const queue = [[x, y]];
      visited.add(key(x, y));
      while (queue.length) {
        const [cx, cy] = queue.shift();
        comp.add(key(cx, cy));
        for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]]) {
          if (walk(nx, ny) && !visited.has(key(nx, ny))) {
            visited.add(key(nx, ny));
            queue.push([nx, ny]);
          }
        }
      }
      if (comp.size > best.size) best = comp;
    }
  }
  return best;
}

/**
 * 边缘门落点：传送口必须在路上、与路网连通、确定性。
 * 1) 优先：该图 `mainAreaPoints`（真实路网节点，互相连通）里**离指定边最近**的点 → 门一定在路网上。
 * 2) 兜底（无路网点）：该边上属于**最大连通可走块**的格中离该边最近者（再以贴近中点为次序）。
 * 返回像素坐标（mainAreaPoints 本就是像素中心；兜底格转为格中心像素）。确定性、无随机。
 */
export function portalOnSide(grid, gw, gh, tile, side, mainAreaPoints) {
  const W = gw * tile;
  const H = gh * tile;
  const distToSidePx = (px, py) =>
    side === "north" ? py : side === "south" ? H - py : side === "west" ? px : W - px;

  const pts = Array.isArray(mainAreaPoints)
    ? mainAreaPoints.filter((p) => p && typeof p.x === "number" && typeof p.y === "number")
    : [];
  if (pts.length > 0) {
    let best = pts[0];
    let bestD = distToSidePx(best.x, best.y);
    for (const p of pts) {
      const d = distToSidePx(p.x, p.y);
      // 次序：边距相等时取更靠图心横/纵中线者，保证两次同输入完全一致。
      if (d < bestD) {
        best = p;
        bestD = d;
      }
    }
    return { x: best.x, y: best.y };
  }

  // 兜底：最大连通可走块中离该边最近的格（次序：贴近中点）。
  const comp = largestWalkableComponent(grid, gw, gh);
  const midX = Math.floor(gw / 2);
  const midY = Math.floor(gh / 2);
  let best = { gx: midX, gy: midY };
  let bestScore = Infinity;
  for (const k of comp) {
    const [gx, gy] = k.split(",").map(Number);
    const edgeDist =
      side === "north" ? gy : side === "south" ? gh - 1 - gy : side === "west" ? gx : gw - 1 - gx;
    const perp = side === "north" || side === "south" ? Math.abs(gx - midX) : Math.abs(gy - midY);
    const score = edgeDist * 100000 + perp; // 主序边距，次序贴近中点 → 确定性唯一
    if (score < bestScore) {
      bestScore = score;
      best = { gx, gy };
    }
  }
  return { x: best.gx * tile + Math.floor(tile / 2), y: best.gy * tile + Math.floor(tile / 2) };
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
    const fromPortal = portalOnSide(f._wg.grid, f._wg.gridWidth, f._wg.gridHeight, f._ws.tileSize, e.fromSide, f.mainAreaPoints);
    const toPortal = portalOnSide(t._wg.grid, t._wg.gridWidth, t._wg.gridHeight, t._ws.tileSize, e.toSide, t.mainAreaPoints);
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

  // Phase 3：附加 vendors.json（确定性，按各保留角色的职业生成）。
  writeVendorsJson(outDir);

  return { maps: enriched.map((m) => ({ id: m.id, name: m.name, char: m._char })), mapGraph };
}

// CLI：组合两个内置示例世界。仅在被直接运行时执行（被 import 时只暴露函数，便于单测无副作用）。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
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
}
