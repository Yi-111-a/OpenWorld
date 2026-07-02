/**
 * 新链路 C · 总编排 CLI
 * 一句话 + 网格尺寸 → 完整可玩世界（design → art → collision → build）。
 *
 * 用法:
 *   node generators/worldgen/run.mjs "一句话描述" <cols> <rows> [--world-id=xxx] [--density=1.5] [--fake]
 *
 * 步骤:
 *   1. mkdir runDir = output/worldgen-runs/<时间戳>
 *   2. runDesign  → world-design.json + layout.json
 *   3. runArt     → tiles/cell_R_C.png + stitched.png
 *   4. runCollision → walk/cell_R_C/05-walkable-grid.json
 *   5. runBuild   → output/worlds/<worldId>/（可玩 bundle）
 *
 * --fake: 给各子步骤设 WORLDGEN_FAKE=1（离线确定性，不发网络请求，不需要 key）。
 * env: APIMART_API_KEY / APIMART_BASE_URL / APIMART_MODEL（出图）；LLM key（设计层）。
 */

import { mkdirSync } from "fs";
import { join, dirname, basename } from "path";
import { fileURLToPath, pathToFileURL } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "../..");

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (const a of argv) {
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=");
      flags[k] = v === undefined ? true : v;
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function timestampRunId() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// 动态 import 兄弟模块（用 file URL，规避相对路径解析问题）。
async function loadStep(file, exportName) {
  const url = pathToFileURL(join(__dirname, file)).href;
  const mod = await import(url);
  if (typeof mod[exportName] !== "function") {
    throw new Error(`模块 ${file} 未导出 ${exportName}()`);
  }
  return mod[exportName];
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const userPrompt = positional[0];
  const gridCols = Number(positional[1]);
  const gridRows = Number(positional[2]);

  if (!userPrompt || !Number.isInteger(gridCols) || !Number.isInteger(gridRows) || gridCols <= 0 || gridRows <= 0) {
    console.error(
      '用法: node generators/worldgen/run.mjs "一句话描述" <cols> <rows> [--world-id=xxx] [--density=1.5] [--fake]',
    );
    process.exit(1);
  }

  const density = flags.density !== undefined ? Number(flags.density) : 1.5;
  const fake = Boolean(flags.fake);
  if (fake) {
    process.env.WORLDGEN_FAKE = "1";
    console.log("[worldgen/run] --fake：离线确定性模式（WORLDGEN_FAKE=1，无需 key/外网）");
  }

  const runId = timestampRunId();
  const runDir = join(REPO_ROOT, "output", "worldgen-runs", runId);
  const worldId = (flags["world-id"] && String(flags["world-id"])) || `worldgen-${runId}`;
  mkdirSync(runDir, { recursive: true });

  console.log(`[worldgen/run] runId=${runId}`);
  console.log(`[worldgen/run] runDir=${runDir}`);
  console.log(`[worldgen/run] 网格=${gridCols}×${gridRows} density=${density} worldId=${worldId}`);
  console.log(`[worldgen/run] prompt="${userPrompt}"`);

  const t0 = Date.now();

  // ---- Step 1: 设计 ----
  try {
    console.log("\n[worldgen/run] (1/4) 设计层 runDesign …");
    const runDesign = await loadStep("design.mjs", "runDesign");
    const r = await runDesign({ userPrompt, gridCols, gridRows, density, outDir: runDir });
    console.log(`[worldgen/run] ✓ 设计完成 —— 地块=${r?.blockCount ?? "?"} 角色=${r?.characterCount ?? "?"}`);
  } catch (err) {
    console.error("[worldgen/run] ✗ 设计层失败:", err?.message || err);
    process.exit(2);
  }

  // ---- Step 2: 出图 ----
  try {
    console.log("\n[worldgen/run] (2/4) 出图层 runArt …");
    const runArt = await loadStep("art.mjs", "runArt");
    await runArt({ runDir });
    console.log("[worldgen/run] ✓ 出图完成 —— tiles/ + stitched.png");
  } catch (err) {
    console.error("[worldgen/run] ✗ 出图层失败:", err?.message || err);
    process.exit(3);
  }

  // ---- Step 3: 碰撞/可达 ----
  try {
    console.log("\n[worldgen/run] (3/4) 碰撞层 runCollision …");
    const runCollision = await loadStep("collision.mjs", "runCollision");
    await runCollision({ runDir });
    console.log("[worldgen/run] ✓ 碰撞完成 —— walk/cell_R_C/05-walkable-grid.json");
  } catch (err) {
    console.error("[worldgen/run] ✗ 碰撞层失败:", err?.message || err);
    process.exit(4);
  }

  // ---- Step 4: 组装 ----
  let built;
  try {
    console.log("\n[worldgen/run] (4/4) 组装层 runBuild …");
    const runBuild = await loadStep("build-world.mjs", "runBuild");
    built = await runBuild({ runDir, worldId });
    console.log(`[worldgen/run] ✓ 组装完成 —— ${built.worldDir}`);
  } catch (err) {
    console.error("[worldgen/run] ✗ 组装层失败:", err?.message || err);
    process.exit(5);
  }

  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n[worldgen/run] ========== 全链路完成（${secs}s）==========`);
  console.log(`世界目录: ${built.worldDir}`);
  console.log(`格数: ${built.mapCount}  角色: ${built.characterCount}`);
  console.log("\n如何起服/起客户端:");
  console.log(`  1) 服务端:  WORLD_DIR="${built.worldDir}" PORT=3100 npx tsx server/src/index.ts`);
  console.log(`  2) 客户端:  cd client && npx vite --port 3200`);
  console.log("  3) 浏览器:  打开 http://localhost:3200 （客户端默认连本地服务端）");
}

const isMain = process.argv[1] && basename(process.argv[1]) === "run.mjs";
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
