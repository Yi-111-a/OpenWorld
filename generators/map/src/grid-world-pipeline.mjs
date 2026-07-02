// generators/map/src/grid-world-pipeline.mjs
// 九宫格世界一体化 CLI：design → layout → sketch → bundle →(可选) skin。
//   node generators/map/src/grid-world-pipeline.mjs --prompt "一句世界" --seed 271828 --style pixel --output output/bianjing-grid
//   也可 --design <design.json>。模式：--design-only --layout-only --sketch-only --bundle --skin --seamless --offline --real-image-gen
// 离线默认（无真实 API）：design/layout/sketch/bundle 全部确定性完成；皮肤用确定性像素草图降级。
// 真实出图需显式 --real-image-gen 且配 IMAGE_GEN_* env（env 门控、不进 CI、可降级、不泄漏 key）。
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { spawnSync } from "child_process";
import { buildGridLayout, PALETTE, validateContentDensity, scoreWorldPlayability, T } from "./grid-world.mjs";
import { writeGridWorld, writeGlobalWorld } from "./grid-world-bundle.mjs";
import { buildGlobalWorldBlueprint } from "./grid-global-blueprint.mjs";
import { reviewGlobalLayout } from "./grid-layout-review.mjs";
import { encodePng } from "./multi-map-runner.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const a = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t.startsWith("--")) { const k = t.slice(2); if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) { a[k] = argv[++i]; } else a[k] = true; }
    else a._.push(t);
  }
  return a;
}
const args = parseArgs(process.argv.slice(2));
const SEED = Number(args.seed || 271828);
const OUT = args.output || "output/grid-world";
const STYLE = args.style || process.env.GRID_WORLD_RENDER_STYLE || "pixel";

// —— 确定性 prompt → 9 宫格设计（离线兜底；真实可改用工作流 grid-world-design 产 design.json）——
const KW = [
  [/市集|集市|market|夜市|御街/, "market"], [/酒楼|酒肆|商铺|商业|commercial|樊楼/, "commercial"],
  [/居民|民居|坊|residential|住/, "residential"], [/铁匠|工坊|作坊|workshop|匠/, "workshop"],
  [/码头|港|渡|port/, "port"], [/庙|寺|temple|祠/, "temple"], [/宫|殿|官署|palace|衙/, "palace"],
  [/园|林|garden|花|池|苑/, "garden"], [/村|village/, "village"],
];
function deriveDesignFromPrompt(prompt, seed) {
  const found = [];
  for (const [re, k] of KW) if (re.test(prompt)) found.push(k);
  // 中心 market，其余从命中关键词 + 兜底池循环填充。
  const pool = found.length ? found : ["market", "residential", "workshop", "garden"];
  const fill = ["market", "commercial", "residential", "workshop", "port", "temple", "palace", "garden", "village"];
  const kindAt = (i) => i === 4 ? "market" : (pool[i % pool.length] || fill[i % fill.length]);
  const cells = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const conn = [];
    if (r > 0) conn.push("N"); if (r < 2) conn.push("S"); if (c > 0) conn.push("W"); if (c < 2) conn.push("E"); // 全连通(满网格)
    cells.push({ row: r, col: c, kind: kindAt(r * 3 + c), connects: conn, area: `${prompt.slice(0, 6)}·${r}${c}` });
  }
  return { worldName: prompt.slice(0, 16) || "九宫格世界", seed, paletteHint: prompt, originalPrompt: prompt, cells };
}

// 1) DESIGN
let design;
if (args.design) design = JSON.parse(readFileSync(args.design, "utf8"));
else if (args.prompt && typeof args.prompt === "string") design = deriveDesignFromPrompt(args.prompt, SEED);
else { console.error("需要 --design <file> 或 --prompt \"一句世界\""); process.exit(1); }
design.seed = design.seed ?? SEED;

mkdirSync(OUT, { recursive: true });
mkdirSync(join(OUT, "sketches"), { recursive: true });
writeFileSync(join(OUT, "design.json"), JSON.stringify(design, null, 2));
console.log(`[pipeline] design: ${design.worldName} (${design.cells?.length ?? design.kinds?.length ?? 0} 处, seed ${design.seed}, style ${STYLE})`);
if (args["design-only"]) process.exit(0);

// —— 全局 Blueprint 路径（WX-GEN-REQ-012 去棋盘）：连续世界坐标 → 道路/聚落 → 切片 → 道路穿越产 portal ——
//    与默认 3×3 路径并存；--global-layout 启用。其余下游（无缝上皮）后续迭代复用。
if (args["global-layout"]) {
  const GSEM = { [T.GRASS]: [150, 200, 150], [T.ROAD]: [255, 220, 0], [T.WATER]: [0, 90, 230], [T.TREE]: [30, 120, 40], [T.BRIDGE]: [170, 120, 60], [T.FLOOR]: [225, 225, 210], [T.ROCK]: [130, 130, 130], [T.FLOWER]: [240, 150, 200], [T.STALL]: [255, 140, 0], [T.PROP]: [120, 90, 60], [T.WALL]: [200, 30, 30], [T.LANDMARK]: [90, 40, 120], [T.ANCHOR]: [200, 240, 180] };
  const gdesign = {
    worldName: design.worldName, originalPrompt: design.originalPrompt || design.paletteHint || design.worldName,
    paletteHint: design.paletteHint || "", contentLanguage: design.contentLanguage || "zh", seed: design.seed,
    // 手写 design 直接给 kinds/areas/themes（平行数组，spec[0]→core）；否则从 cells 取 kinds。
    kinds: design.kinds && design.kinds.length ? design.kinds : (Array.isArray(design.cells) && design.cells.length ? [...new Set(design.cells.map((c) => c.kind).filter(Boolean))] : undefined),
    areas: design.areas, themes: design.themes,
    // 大宅/填空开关（直传）。
    mansion: design.mansion, gardenFill: design.gardenFill, keepClear: design.keepClear,
  };
  const bp = buildGlobalWorldBlueprint(gdesign, { n: 3, blk: 64, seed: design.seed });
  const review = reviewGlobalLayout(bp);
  const c = bp.connectivity;
  console.log(`[global] pois ${bp.pois.length} | roads ${bp.roads.length} | portals ${bp.portals.length} | 连通 ${c.tileTravelAllReachable ? "✓" : "✗"} | 可走块 ${bp.connectivity.walkableComponents} | checkerboard ${review.checkerboardScore} | pass ${review.pass ? "✓" : "✗"}`);
  if (!review.pass) console.log("  布局 issues:", review.issues.join(", "));

  // 整图草图：visual（无 tile 边界，作上皮输入）/ semantic / debug（叠 tile 边界 + portal，仅开发）。
  const renderGridPng = (file, colorOf, ts, opts = {}) => {
    const big = bp.gridW, Wp = big * ts, b = Buffer.alloc(Wp * Wp * 4);
    const put = (x, y, col) => { if (x < 0 || y < 0 || x >= Wp || y >= Wp) return; const i = (y * Wp + x) * 4; b[i] = col[0]; b[i + 1] = col[1]; b[i + 2] = col[2]; b[i + 3] = 255; };
    for (let y = 0; y < big; y++) for (let x = 0; x < big; x++) { const col = colorOf(bp.grid[y][x]); for (let dy = 0; dy < ts; dy++) for (let dx = 0; dx < ts; dx++) put(x * ts + dx, y * ts + dy, col); }
    if (opts.boundaries) { for (let k = 1; k < bp.n; k++) { const p = k * bp.blk * ts; for (let q = 0; q < Wp; q++) { put(p, q, [255, 0, 0]); put(q, p, [255, 0, 0]); } } }
    if (opts.portals) for (const pt of bp.portals) { const cx = pt.world.x * ts, cy = pt.world.y * ts; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) put(cx + dx, cy + dy, [0, 255, 255]); }
    writeFileSync(file, encodePng(Wp, Wp, b));
  };
  renderGridPng(join(OUT, "sketches", "global-visual.png"), (t) => PALETTE[t] || [255, 0, 255], 4);
  renderGridPng(join(OUT, "sketches", "global-semantic.png"), (t) => GSEM[t] || [0, 0, 0], 4);
  renderGridPng(join(OUT, "sketches", "global-debug.png"), (t) => GSEM[t] || [0, 0, 0], 4, { boundaries: true, portals: true });

  // 每张分块草图（无 tile 边界），供后续 FrameRonin 上皮逐块输入。
  const tilesDir = join(OUT, "tiles"); mkdirSync(tilesDir, { recursive: true });
  const ts2 = 6;
  for (let r = 0; r < bp.n; r++) for (let cc = 0; cc < bp.n; cc++) {
    const Wp = bp.blk * ts2, b = Buffer.alloc(Wp * Wp * 4);
    for (let y = 0; y < bp.blk; y++) for (let x = 0; x < bp.blk; x++) { const col = PALETTE[bp.grid[r * bp.blk + y][cc * bp.blk + x]] || [255, 0, 255]; for (let dy = 0; dy < ts2; dy++) for (let dx = 0; dx < ts2; dx++) { const i = ((y * ts2 + dy) * Wp + (x * ts2 + dx)) * 4; b[i] = col[0]; b[i + 1] = col[1]; b[i + 2] = col[2]; b[i + 3] = 255; } }
    writeFileSync(join(tilesDir, `tile_${r}_${cc}.png`), encodePng(Wp, Wp, b));
  }

  writeFileSync(join(OUT, "sketches", "global-report.json"), JSON.stringify({
    seed: bp.seed, n: bp.n, blk: bp.blk, review, connectivity: bp.connectivity,
    pois: bp.pois, roads: bp.roads, portals: bp.portals,
  }, null, 2));
  console.log(`[global] sketches -> ${join(OUT, "sketches")}/{global-visual,global-semantic,global-debug}.png + ${bp.n * bp.n} tiles/ + global-report.json`);
  if (args["sketch-only"] || args["layout-only"]) process.exit(review.pass ? 0 : 0);

  const { maps, mapGraph } = writeGlobalWorld(bp, OUT);
  console.log(`[global] bundle -> ${OUT}/config/world.json (${maps.length} 图 / ${mapGraph.length} 边)`);

  // SKIN（全局无缝上皮，env 门控；复用 grid-global-seamless-skin.mjs，离线降级用确定性草图皮）。
  if (args["real-image-gen"] && (args.skin || args.seamless)) {
    const imgDir = join(OUT, "images"); mkdirSync(imgDir, { recursive: true });
    console.log("[global] seamless skin: grid-global-seamless-skin.mjs (真实出图)…");
    const r = spawnSync(process.execPath, [join(__dirname, "grid-global-seamless-skin.mjs"), join(OUT, "design.json"), imgDir], { stdio: "inherit", env: { ...process.env, GRID_WORLD_RENDER_STYLE: STYLE } });
    let baked = 0;
    for (let rr = 0; rr < bp.n; rr++) for (let cc = 0; cc < bp.n; cc++) {
      const src = join(imgDir, `skin-${rr}-${cc}.png`), dst = join(OUT, "map", `cell_${rr}_${cc}`, "06-background.png");
      if (existsSync(src) && existsSync(dirname(dst))) { copyFileSync(src, dst); baked++; }
    }
    console.log(`[global] baked ${baked}/${bp.n * bp.n} 皮 → bundle map/<id>/06-background.png`);
    process.exit(r.status || 0);
  } else if (args.skin || args.seamless) {
    console.log("[global] skin: 未加 --real-image-gen 或无 IMAGE_GEN_* → 跳过真实出图（确定性 bundle 已可玩）。");
  }
  process.exit(0);
}

// 2) LAYOUT
const L = buildGridLayout(design, { rich: true, seed: design.seed });
const v = validateContentDensity(L);
const sc = scoreWorldPlayability(L);
console.log(`[pipeline] layout: 阻挡 ${(L.blockedRatio * 100) | 0}% | 连通 ${L.connectivity.allReachable ? "✓" : "✗"} | 密度 ${v.ok ? "✓" : "✗"} | 可玩 ${sc.ok ? "✓" : "✗"}(mean ${sc.meanScore})`);
if (!sc.ok) console.log("  低分格:", sc.failing.join("; "));
writeFileSync(join(OUT, "sketches", "layout.json"), JSON.stringify({ n: L.n, blk: L.blk, plans: L.plans, playability: sc }, null, 2));
if (args["layout-only"]) process.exit(0);

// 3) SKETCH（视觉草图 + 语义图）
function renderPng(file, colorOf, ts = 6) {
  const big = L.gridW, Wp = big * ts, b = Buffer.alloc(Wp * Wp * 4);
  for (let y = 0; y < big; y++) for (let x = 0; x < big; x++) { const c = colorOf(L.grid[y][x]); for (let dy = 0; dy < ts; dy++) for (let dx = 0; dx < ts; dx++) { const i = ((y * ts + dy) * Wp + (x * ts + dx)) * 4; b[i] = c[0]; b[i + 1] = c[1]; b[i + 2] = c[2]; b[i + 3] = 255; } }
  writeFileSync(file, encodePng(Wp, Wp, b));
}
const SEMANTIC = { [T.GRASS]: [150, 200, 150], [T.ROAD]: [255, 220, 0], [T.WATER]: [0, 90, 230], [T.TREE]: [30, 120, 40], [T.BRIDGE]: [170, 120, 60], [T.FLOOR]: [225, 225, 210], [T.ROCK]: [130, 130, 130], [T.FLOWER]: [240, 150, 200], [T.STALL]: [255, 140, 0], [T.PROP]: [120, 90, 60], [T.WALL]: [200, 30, 30], [T.LANDMARK]: [90, 40, 120], [T.ANCHOR]: [200, 240, 180], [T.COUNTER]: [150, 60, 160], [T.BED]: [150, 60, 160], [T.FORGE]: [150, 60, 160], [T.ANVIL]: [150, 60, 160], [T.SHELF]: [150, 60, 160], [T.TABLE]: [150, 60, 160], [T.FURNITURE_SOLID]: [150, 60, 160], [T.FURNITURE_SOFT]: [230, 180, 220] };
renderPng(join(OUT, "sketches", "visual.png"), (t) => PALETTE[t] || [255, 0, 255]);
renderPng(join(OUT, "sketches", "semantic.png"), (t) => SEMANTIC[t] || [0, 0, 0]);
console.log(`[pipeline] sketch -> ${join(OUT, "sketches")}/{visual,semantic}.png + layout.json`);
if (args["sketch-only"]) process.exit(0);

// 4) BUNDLE（可玩多图）
const { maps, mapGraph } = writeGridWorld(design, OUT, { rich: true });
console.log(`[pipeline] bundle -> ${OUT}/config/world.json (${maps.length} 图 / ${mapGraph.length} 边)`);
if (args.bundle && !args.skin && !args.seamless) process.exit(0);

// 5) SKIN（真实出图，env 门控）
if (args["real-image-gen"] && (args.skin || args.seamless)) {
  const script = args.seamless ? "grid-world-seamless-skin.mjs" : "grid-world-skin.mjs";
  const imgDir = join(OUT, "images"); mkdirSync(imgDir, { recursive: true });
  console.log(`[pipeline] skin: ${script} (真实出图)…`);
  const r = spawnSync(process.execPath, [join(__dirname, script), join(OUT, "design.json"), imgDir], { stdio: "inherit", env: { ...process.env, GRID_WORLD_RENDER_STYLE: STYLE } });
  // 烘焙：把每块皮 skin-r-c.png 覆盖到 bundle 的 map/cell_r_c/06-background.png（客户端实际渲染的就是它）。
  let baked = 0;
  for (const cell of design.cells) {
    const src = join(imgDir, `skin-${cell.row}-${cell.col}.png`);
    const dst = join(OUT, "map", `cell_${cell.row}_${cell.col}`, "06-background.png");
    if (existsSync(src) && existsSync(dirname(dst))) { copyFileSync(src, dst); baked++; }
  }
  console.log(`[pipeline] baked ${baked}/${design.cells.length} 皮 → bundle map/<id>/06-background.png（客户端将渲染像素皮）`);
  process.exit(r.status || 0);
} else if (args.skin || args.seamless) {
  console.log("[pipeline] skin: 未加 --real-image-gen 或无 IMAGE_GEN_* → 跳过真实出图（已产确定性草图/bundle，可玩）。");
}
console.log("[pipeline] done.");
