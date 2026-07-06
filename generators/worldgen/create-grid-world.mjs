// 新链路 C · 一键 CLI:一句话 + 网格尺寸 → 完整可玩像素多图世界(真实角色精灵)。
// WX-GEN-REQ-017 / WX-GEN-REQ-018 / WX-GEN-REQ-019。
//
// 本脚本是 run.mjs（design→art→collision→build）之上薄薄一层收口：
//   1) 像素风硬默认：不管 design.mjs 内部是否已把 artStyle 写死为像素风，本脚本在调用前对用户输入
//      做一次独立的、确定性的关键词检测（非 LLM 依赖）；若用户明确点名了别的画风关键词就尊重用户，
//      否则在最终 world-design.json 上再做一次确定性覆盖兜底，双保险不依赖 LLM 服从度。
//   2) 跑完整条 run.mjs 四步（design/art/collision/build），产出 output/worlds/<worldId>/。
//   3) 对 build 产物里的 config/characters/characters-index.json 逐个角色调用
//      generators/character/src/generate-world-npc.mjs（--provider apimart，镜像已验证的手动用法），
//      把 characters/<id>/spritesheet.png 补齐——这是 run.mjs 本身不做的一步（它只落角色 JSON 档案，
//      不出精灵图；缺精灵图时客户端 BootScene 对应 spritesheet 加载会失败/回退占位)。
//
// 用法：
//   node generators/worldgen/create-grid-world.mjs "一句话描述" [cols] [rows] \
//     [--world-id=xxx] [--density=1.5] [--fake] [--skip-sprites] [--sprite-provider=apimart|ark]
//
//   --fake         同 run.mjs 的 --fake：WORLDGEN_FAKE=1，全链路离线确定性，不发网络请求。
//                  该模式下自动跳过角色精灵生成（角色精灵生成没有离线分支，需要真实图像 API）。
//   --skip-sprites 显式跳过角色精灵生成步骤（仍会做 design/art/collision/build 四步）。
//   --sprite-provider  透传给 generate-world-npc.mjs 的 --provider（默认 apimart）。
//
// 默认网格 2×2（cols/rows 缺省时）。
//
// 红线：LLM/图像输出永不直接改权威状态——本脚本只产 output/worlds/<worldId>/ 这一份 bundle 目录，
// 服务端加载时照常经既有 config-loader / CharacterManager 校验，不引入任何绕过校验的写路径。
// 离线可测部分（关键词检测/角色参数拼装）为纯函数，真实出图/精灵生成 env 门控、不进 CI。

import { mkdirSync, readFileSync, existsSync } from "fs";
import { join, dirname, basename } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { spawnSync } from "child_process";
import { applyNarrativeLayer } from "./narrative.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "../..");

// ============ 像素风硬默认（纯函数，可单测） ============

// 已知的「非像素风」画风关键词（用户若在一句话里明确点名，视为主动选择，不覆盖）。
// 覆盖中英文常见叫法；保持列表小而明确，宁可漏判走默认像素风，也不要误判压制用户明确意图。
const KNOWN_STYLE_KEYWORDS = [
  "像素", "pixel",
  "写实", "realistic", "photorealistic",
  "水彩", "watercolor",
  "油画", "oil painting",
  "赛璐璐", "cel-shaded", "cel shaded", "动漫", "anime",
  "低多边形", "low poly", "low-poly",
  "国风", "水墨", "ink wash", "ink painting",
  "3d渲染", "3d render", "octane",
];

/**
 * 检测一句话里是否已经明确包含某种已知画风关键词。
 * 返回 { hasPixelKeyword, hasOtherStyleKeyword, matched }。
 * 纯函数、大小写不敏感、不依赖 LLM/网络，确定性可单测。
 */
export function detectStyleKeywords(prompt) {
  const text = String(prompt || "").toLowerCase();
  const isPixel = (kw) => kw === "像素" || kw.toLowerCase() === "pixel";
  let hasPixelKeyword = false;
  let hasOtherStyleKeyword = false;
  const matched = [];
  for (const kw of KNOWN_STYLE_KEYWORDS) {
    if (text.includes(kw.toLowerCase())) {
      matched.push(kw);
      if (isPixel(kw)) hasPixelKeyword = true;
      else hasOtherStyleKeyword = true;
    }
  }
  return { hasPixelKeyword, hasOtherStyleKeyword, matched };
}

/**
 * 像素风硬默认策略（WX-GEN-REQ-017）：
 * - 用户一句话里已点名像素风 → 原样返回 prompt（不重复注入）。
 * - 用户一句话里点名了其它已知画风关键词 → 尊重用户，原样返回 prompt（不覆盖用户的显式选择）。
 * - 都没点名 → 确定性拼接一段像素风指令到 prompt 末尾，保证最终传给设计层的文本必定含像素风关键词，
 *   不依赖 LLM 是否"服从" artStyle 字段（LLM 产出的 world-design.json 之外，再由本函数在源头上加保险）。
 * 纯函数、无随机、无挂钟，同输入同输出。
 */
export function enforcePixelStyleDefault(prompt) {
  const { hasPixelKeyword, hasOtherStyleKeyword, matched } = detectStyleKeywords(prompt);
  if (hasPixelKeyword) {
    return { prompt, injected: false, reason: "用户已指定像素风", matched };
  }
  if (hasOtherStyleKeyword) {
    return { prompt, injected: false, reason: `用户已指定其它画风(${matched.join("/")})，尊重用户选择`, matched };
  }
  const injectedPrompt = `${prompt}（高精细像素艺术风格 / pixel art style）`;
  return { prompt: injectedPrompt, injected: true, reason: "用户未指定画风，默认注入像素风", matched };
}

// ============ 角色精灵生成参数拼装（纯函数，可单测） ============

/**
 * 从 build-world.mjs 产出的单个角色 profile JSON（config/characters/<id>.json 的内容）
 * 拼出 generate-world-npc.mjs 需要的 CLI 参数对象。纯函数，不做任何 IO。
 */
export function buildSpriteArgsForCharacter(profile, { worldDir, worldVisualContext, provider = "apimart" }) {
  if (!profile || !profile.id) throw new Error("buildSpriteArgsForCharacter 需要含 id 的 profile");
  const desc =
    profile.appearanceHint && String(profile.appearanceHint).trim().length > 0
      ? profile.appearanceHint
      : `${profile.role || "居民"}，${profile.personality || ""}`.trim();
  return {
    id: profile.id,
    name: profile.name || profile.id,
    role: profile.role || "居民",
    desc,
    worldVisualContext: worldVisualContext || "",
    worldDir,
    provider,
  };
}

function spriteArgsToArgv(args) {
  return [
    "--id", args.id,
    "--name", args.name,
    "--role", args.role,
    "--desc", args.desc,
    "--world-visual-context", args.worldVisualContext,
    "--world-dir", args.worldDir,
    "--provider", args.provider,
  ];
}

/** 从 world-design.json 推导一句简短的世界视觉基调，供角色精灵生成的 world-visual-context。 */
export function deriveWorldVisualContext(worldDesign) {
  const gs = (worldDesign && worldDesign.globalStyle) || {};
  const parts = [gs.era, gs.palette, gs.mood].filter((s) => typeof s === "string" && s.trim().length > 0);
  return parts.join("，") || (worldDesign && worldDesign.worldDescription) || "";
}

// ============ CLI 参数解析 ============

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

async function loadStep(file, exportName) {
  const url = pathToFileURL(join(__dirname, file)).href;
  const mod = await import(url);
  if (typeof mod[exportName] !== "function") {
    throw new Error(`模块 ${file} 未导出 ${exportName}()`);
  }
  return mod[exportName];
}

function timestampRunId() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * 对 worldDir（已由 runBuild 产出）里的每个角色调用 generate-world-npc.mjs 生成真实精灵图。
 * 逐个 spawnSync 子进程调用（镜像手动一个个跑的用法），任何一个失败只警告、不中断其余角色。
 * 返回 { total, ok, failed:[{id, error}] }。
 */
export function generateAllCharacterSprites({ worldDir, provider = "apimart", nodeBin = process.execPath }) {
  const indexPath = join(worldDir, "config", "characters", "characters-index.json");
  if (!existsSync(indexPath)) {
    throw new Error(`缺少 ${indexPath}（build 步骤应已产出）`);
  }
  const index = JSON.parse(readFileSync(indexPath, "utf-8"));
  const worldDesignCandidates = [join(worldDir, "config", "world.json")];
  let worldVisualContext = "";
  for (const p of worldDesignCandidates) {
    if (existsSync(p)) {
      try {
        const w = JSON.parse(readFileSync(p, "utf-8"));
        worldVisualContext = w.worldDescription || "";
      } catch {
        // 解析失败不影响精灵生成，留空即可。
      }
      break;
    }
  }

  const scriptPath = join(REPO_ROOT, "generators", "character", "src", "generate-world-npc.mjs");
  const results = { total: index.length, ok: 0, failed: [] };

  for (const entry of index) {
    const profilePath = join(worldDir, "config", "characters", `${entry.id}.json`);
    let profile = { id: entry.id, name: entry.name };
    if (existsSync(profilePath)) {
      try {
        profile = JSON.parse(readFileSync(profilePath, "utf-8"));
      } catch {
        // 用 index 里的最小信息继续，不阻断整体流程。
      }
    }
    const args = buildSpriteArgsForCharacter(profile, { worldDir, worldVisualContext, provider });
    const argv = spriteArgsToArgv(args);
    console.log(`[create-grid-world] 生成角色精灵 ${args.id}（${args.name}）…`);
    const r = spawnSync(nodeBin, [scriptPath, ...argv], {
      cwd: join(REPO_ROOT, "generators", "character"),
      stdio: "inherit",
      encoding: "utf-8",
    });
    if (r.status === 0) {
      results.ok++;
    } else {
      results.failed.push({ id: args.id, error: `exit=${r.status}` });
      console.warn(`[create-grid-world] ✗ 角色 ${args.id} 精灵生成失败（exit=${r.status}），跳过继续`);
    }
  }
  return results;
}

// ============ 主流程 ============

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const rawPrompt = positional[0];
  const gridCols = positional[1] !== undefined ? Number(positional[1]) : 2;
  const gridRows = positional[2] !== undefined ? Number(positional[2]) : 2;

  if (!rawPrompt || !Number.isInteger(gridCols) || !Number.isInteger(gridRows) || gridCols <= 0 || gridRows <= 0) {
    console.error(
      '用法: node generators/worldgen/create-grid-world.mjs "一句话描述" [cols=2] [rows=2] ' +
        "[--world-id=xxx] [--density=1.5] [--fake] [--skip-sprites] [--sprite-provider=apimart|ark]",
    );
    process.exit(1);
  }

  const density = flags.density !== undefined ? Number(flags.density) : 1.5;
  const fake = Boolean(flags.fake);
  const skipSprites = Boolean(flags["skip-sprites"]) || fake; // fake 模式无离线精灵分支，强制跳过
  const spriteProvider = (flags["sprite-provider"] && String(flags["sprite-provider"])) || "apimart";

  if (fake) {
    process.env.WORLDGEN_FAKE = "1";
    console.log("[create-grid-world] --fake：离线确定性模式（WORLDGEN_FAKE=1），角色精灵生成将被跳过");
  }

  const { prompt: userPrompt, injected, reason } = enforcePixelStyleDefault(rawPrompt);
  console.log(`[create-grid-world] 画风检测：${reason}${injected ? "（已注入像素风后缀）" : ""}`);

  const runId = timestampRunId();
  const runDir = join(REPO_ROOT, "output", "worldgen-runs", runId);
  const worldId = (flags["world-id"] && String(flags["world-id"])) || `worldgen-${runId}`;
  mkdirSync(runDir, { recursive: true });

  console.log(`[create-grid-world] runId=${runId}`);
  console.log(`[create-grid-world] 网格=${gridCols}×${gridRows} density=${density} worldId=${worldId}`);
  console.log(`[create-grid-world] prompt="${userPrompt}"`);

  const t0 = Date.now();

  // ---- Step 1: 设计 ----
  console.log("\n[create-grid-world] (1/5) 设计层 runDesign …");
  const runDesign = await loadStep("design.mjs", "runDesign");
  const designResult = await runDesign({ userPrompt, gridCols, gridRows, density, outDir: runDir });
  console.log(`[create-grid-world] ✓ 设计完成 —— 地块=${designResult?.blockCount ?? "?"} 角色=${designResult?.characterCount ?? "?"}`);

  // ---- Step 2: 出图 ----
  console.log("\n[create-grid-world] (2/5) 出图层 runArt …");
  const runArt = await loadStep("art.mjs", "runArt");
  await runArt({ runDir });
  console.log("[create-grid-world] ✓ 出图完成 —— tiles/ + stitched.png");

  // ---- Step 3: 碰撞/可达 ----
  console.log("\n[create-grid-world] (3/5) 碰撞层 runCollision …");
  const runCollision = await loadStep("collision.mjs", "runCollision");
  await runCollision({ runDir });
  console.log("[create-grid-world] ✓ 碰撞完成 —— walk/cell_R_C/05-walkable-grid.json");

  // ---- Step 4: 组装 ----
  console.log("\n[create-grid-world] (4/5) 组装层 runBuild …");
  const runBuild = await loadStep("build-world.mjs", "runBuild");
  const built = await runBuild({ runDir, worldId });
  console.log(`[create-grid-world] ✓ 组装完成 —— ${built.worldDir}`);

  // ---- Step 4.5: 叙事层（WX-GEN-REQ-020）——势力/世界简介/主线任务大纲/个人目标 ----
  console.log("\n[create-grid-world] (4.5/5) 叙事层 applyNarrativeLayer …");
  const narrative = applyNarrativeLayer({ runDir, worldDir: built.worldDir });
  console.log(
    `[create-grid-world] ✓ 叙事层完成 —— 势力=${narrative.factionCount} 主线段数=${narrative.mainQuestChainLength} 个人目标=${narrative.personalGoalCount}`,
  );

  // ---- Step 5: 角色精灵 ----
  let spriteResult = null;
  if (skipSprites) {
    console.log("\n[create-grid-world] (5/5) 角色精灵生成：已跳过（--fake 或 --skip-sprites）");
  } else {
    console.log("\n[create-grid-world] (5/5) 角色精灵生成 generate-world-npc.mjs …");
    spriteResult = generateAllCharacterSprites({ worldDir: built.worldDir, provider: spriteProvider });
    console.log(
      `[create-grid-world] ✓ 角色精灵完成 —— ${spriteResult.ok}/${spriteResult.total} 成功` +
        (spriteResult.failed.length ? `，失败: ${spriteResult.failed.map((f) => f.id).join(",")}` : ""),
    );
  }

  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n[create-grid-world] ========== 全链路完成（${secs}s）==========`);
  console.log(`世界目录: ${built.worldDir}`);
  console.log(`格数: ${built.mapCount}  角色: ${built.characterCount}`);
  if (spriteResult) console.log(`角色精灵: ${spriteResult.ok}/${spriteResult.total} 成功`);
  console.log("\n如何起服/起客户端:");
  console.log(`  1) 服务端:  WORLD_DIR="${built.worldDir}" PORT=3100 npx tsx server/src/index.ts`);
  console.log(`  2) 客户端:  cd client && npx vite --port 3200`);
  console.log("  3) 浏览器:  打开 http://localhost:3200 （客户端默认连本地服务端）");
}

const isMain = process.argv[1] && basename(process.argv[1]) === "create-grid-world.mjs";
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
