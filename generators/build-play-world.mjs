// 把「我们的 apimart 无屋顶美术 + walkgrid 碰撞」落成可玩世界:复用 jiafu-global 成品 bundle 格式
// (world.json/mapGraph/TMJ/NPC 全保留),只换每格背景图+可走网格,并把 portal 吸附到可走格、NPC 重映射到对应院落。
// 纯文件操作,无 API。输出 output/worlds/daguanyuan-play。
//   node generators/build-play-world.mjs
import { fileURLToPath } from "url";
import { dirname, join } from "path";
const __dirname = dirname(fileURLToPath(import.meta.url));
const { readFileSync, writeFileSync, existsSync, rmSync, cpSync, readdirSync } = await import("fs");
const sharp = (await import("sharp")).default;
const ROOT = join(__dirname, "..");

const SRC_BUNDLE = join(ROOT, "output/jiafu-global");        // 成品格式来源
const ART = join(ROOT, "output/daguanyuan-9-apimart-v2/tiles"); // 我们的美术
const WALK = join(ROOT, "output/daguanyuan-9-walk/tiles");      // 我们的可走网格
const OUT = join(ROOT, "output/worlds/daguanyuan-play");

// 我们的格 → jiafu cell_R_C(3×3),及美术文件名
const MAP = {
  C: { cell: "cell_1_1", art: "C_中枢.png" }, E: { cell: "cell_1_2", art: "E_藕香榭.png" }, W: { cell: "cell_1_0", art: "W_秋爽斋.png" },
  N: { cell: "cell_0_1", art: "N_栊翠庵.png" }, S: { cell: "cell_2_1", art: "S_稻香村.png" },
  NW: { cell: "cell_0_0", art: "NW_潇湘馆.png" }, NE: { cell: "cell_0_2", art: "NE_蘅芜苑.png" },
  SW: { cell: "cell_2_0", art: "SW_怡红院.png" }, SE: { cell: "cell_2_2", art: "SE_凤姐院.png" },
};
// NPC 重映射到符合我们设计主题的格
const NPC_CELL = { npc_baoyu: "cell_2_0" /*怡红院SW*/, npc_daiyu: "cell_0_0" /*潇湘馆NW*/, npc_liwan: "cell_2_1" /*稻香村S*/, npc_miaoyu: "cell_0_1" /*栊翠庵N*/, npc_xifeng: "cell_2_2" /*凤姐院SE*/, npc_youshi: "cell_1_1" /*中枢*/ };

if (existsSync(OUT)) rmSync(OUT, { recursive: true, force: true });
cpSync(SRC_BUNDLE, OUT, { recursive: true });
console.log("[play] 已复制 bundle -> " + OUT);

const PXW = 1024, PXH = 1024, TILE = 16, GN = 64; // 每格 1024²,64×64 网格,tile16

// 换背景 + 换可走网格
for (const [key, m] of Object.entries(MAP)) {
  const cellDir = join(OUT, "map", m.cell);
  // 背景:我们的美术 → 1024²
  await sharp(readFileSync(join(ART, m.art))).resize(PXW, PXH, { fit: "fill" }).png().toFile(join(cellDir, "06-background.png"));
  // 可走网格:我们的 walkgrid(64×64/16)
  const wg = JSON.parse(readFileSync(join(WALK, key, "05-walkable-grid.json"), "utf8"));
  writeFileSync(join(cellDir, "05-walkable-grid.json"), JSON.stringify({ gridWidth: GN, gridHeight: GN, tileSize: TILE, grid: wg.grid }));
}
console.log("[play] 已换 9 格背景 + 可走网格");

// 读各格网格,提供"吸附到最近可走格"
const gridOf = {};
for (const m of Object.values(MAP)) gridOf[m.cell] = JSON.parse(readFileSync(join(OUT, "map", m.cell, "05-walkable-grid.json"), "utf8")).grid;
function snap(cell, x, y) {
  const g = gridOf[cell]; if (!g) return { x, y };
  let gx = Math.max(0, Math.min(GN - 1, Math.floor(x / TILE))), gy = Math.max(0, Math.min(GN - 1, Math.floor(y / TILE)));
  if (g[gy][gx] === 0) return { x, y };
  // BFS 找最近可走
  const seen = new Set([gy * GN + gx]); const q = [[gx, gy]]; let qi = 0;
  while (qi < q.length) { const [cx, cy] = q[qi++]; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= GN || ny >= GN) continue; const k = ny * GN + nx; if (seen.has(k)) continue; seen.add(k); if (g[ny][nx] === 0) return { x: nx * TILE + TILE / 2 | 0, y: ny * TILE + TILE / 2 | 0 }; q.push([nx, ny]); } }
  return { x, y };
}

// 吸附 mapGraph portal 到可走格
const wjPath = join(OUT, "config", "world.json");
const wj = JSON.parse(readFileSync(wjPath, "utf8"));
let snapped = 0;
for (const e of wj.mapGraph || []) {
  if (e.fromPortal && gridOf[e.fromMapId]) { const s = snap(e.fromMapId, e.fromPortal.x, e.fromPortal.y); if (s.x !== e.fromPortal.x || s.y !== e.fromPortal.y) snapped++; e.fromPortal = s; }
  if (e.toPortal && gridOf[e.toMapId]) { const s = snap(e.toMapId, e.toPortal.x, e.toPortal.y); if (s.x !== e.toPortal.x || s.y !== e.toPortal.y) snapped++; e.toPortal = s; }
}
// 更新世界名/描述
wj.worldName = "红楼梦·大观园(无屋顶春景版)";
writeFileSync(wjPath, JSON.stringify(wj, null, 1));
console.log(`[play] mapGraph portal 吸附可走格:${snapped} 处调整`);

// NPC 重映射到对应院落
const chDir = join(OUT, "config", "characters");
for (const [npc, cell] of Object.entries(NPC_CELL)) {
  const f = join(chDir, npc + ".json"); if (!existsSync(f)) continue;
  const c = JSON.parse(readFileSync(f, "utf8")); c.mapId = cell; c.startPosition = "main_area"; writeFileSync(f, JSON.stringify(c, null, 1));
}
console.log("[play] NPC 已重映射到对应院落:", Object.entries(NPC_CELL).map(([n, c]) => n.replace("npc_", "") + "→" + c).join(", "));
console.log("[play] ✓ 可玩世界就绪 -> " + OUT + "\n    起服:WORLD_DIR 指向它,或它已在 output/worlds 下(服务端默认扫描)。");
