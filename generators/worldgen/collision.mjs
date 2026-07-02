// 新链路 C · 碰撞层 (Step 8-9):把每格美术图重绘成绿=可走/红=挡的二值蒙版 → 下采样 64×64 网格 → 逐格连通修复。
//
// 契约:
//   读入  <runDir>/world-design.json            (拿 gridCols/gridRows)
//         <runDir>/tiles/cell_R_C.png           (每格美术图)
//   产出  <runDir>/walk/cell_R_C/05-walkable-grid.json
//         { gridWidth:64, gridHeight:64, grid:[[0/1,...]] }  其中 0=可走, 1=挡
//         (0/1 语义对齐 server/src/api/walkability.ts:grid[gy][gx]===0 表示可走)
//
// 复用来源:
//   - generators/walkgrid-all9.mjs / repaint-walkgrid.mjs:apimart 图生图重绘调用
//     (curl 异步 submit→poll→download) + 绿/红图下采样成 64×64 网格 (绿=0 可走)。
//   - generators/fix-pertile-connectivity.mjs:fixGrid 逐格连通修复算法
//     (每格所有可走区必须连到该格最大可走块,BFS 凿开孤岛入口)。
//
// env 门控 APIMART_API_KEY(fake 模式除外);key 不写进代码,dotenv 读 ../.env。
// 离线可测:WORLDGEN_FAKE=1 时不调 apimart,用 sharp 从 tile 亮度做确定性绿/红近似。
//
// CLI: node generators/worldgen/collision.mjs <runDir>

import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { spawnSync } from "child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "fs";

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, "../../.env") });
const sharp = (await import("sharp")).default;

// —— 常量 ——
const GU = 64; // 每格网格边长 64×64
const N4 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

// 碰撞重绘提示词(写死,全文)。
const REPAINT_PROMPT =
  "把这张俯视地图重绘成「二值碰撞蒙版」,只改颜色、不改结构:\n" +
  "- 玩家能站立与行走的地面 → 纯绿 #00FF00:道路、庭院、广场、室内地板、桥面、可通行的空地。\n" +
  "- 玩家不能进入或穿过的 → 纯红 #FF0000:墙体、水面、树木/植被、山石、家具、屋顶、栏杆及一切实体装饰。\n" +
  "要求:严格保持原图的构图、边界与比例;不得新增、删除或移动任何结构;输出同尺寸图像;画面只有纯绿与纯红两种颜色,无渐变、无第三色、无描边、无文字、无 UI。";

// ============================================================
// apimart 图生图工具(复用 walkgrid-all9.mjs / repaint-walkgrid.mjs 等价逻辑)
// ============================================================
function makeApimart(workDir) {
  const BASE = (process.env.APIMART_BASE_URL || "https://api.apimart.ai/v1").replace(/\/+$/, "");
  const MODEL = process.env.APIMART_MODEL || "gpt-image-2";
  const KEY = process.env.APIMART_API_KEY || "";
  if (!KEY) throw new Error("无 APIMART_API_KEY(如需离线运行请设 WORLDGEN_FAKE=1)");

  const sleepSync = (ms) => spawnSync(process.execPath, ["-e", `setTimeout(()=>{}, ${ms})`]);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function curlJson(method, url, body) {
    const args = [
      "-sS", "--retry", "3", "--retry-all-errors", "-m", "240",
      "-H", "Connection: close", "-X", method, url,
      "-H", `Authorization: Bearer ${KEY}`, "-H", "Content-Type: application/json",
    ];
    if (body) {
      const t = join(workDir, "_req.json");
      writeFileSync(t, JSON.stringify(body));
      args.push("--data", `@${t}`);
    }
    let last = "";
    for (let a = 1; a <= 5; a++) {
      const r = spawnSync("curl", args, { encoding: "utf8", maxBuffer: 1 << 28 });
      if (r.status === 0 && r.stdout) {
        try {
          return JSON.parse(r.stdout);
        } catch {
          last = r.stdout.slice(0, 160);
        }
      } else last = r.stderr || String(r.status);
      if (a < 5) sleepSync(4000);
    }
    throw new Error("curl:" + last);
  }

  function curlDownload(url, out) {
    for (let a = 1; a <= 5; a++) {
      const r = spawnSync("curl", ["-sS", "--retry", "3", "--retry-all-errors", "-m", "180", "-o", out, url], {
        encoding: "utf8",
      });
      if (r.status === 0) return;
      if (a < 5) sleepSync(4000);
    }
    throw new Error("下载失败");
  }

  // 提交重绘 → 轮询 → 下载,返回本地重绘 PNG 路径。
  async function repaint(tileBuf, outPng) {
    const submit = curlJson("POST", `${BASE}/images/generations`, {
      model: MODEL,
      prompt: REPAINT_PROMPT,
      n: 1,
      size: "1:1",
      resolution: "2k",
      quality: "medium",
      image_urls: [`data:image/png;base64,${tileBuf.toString("base64")}`],
    });
    const id = submit?.data?.[0]?.task_id;
    if (!id) throw new Error("无 task_id");
    let url = null;
    for (let i = 0; i < 120; i++) {
      await sleep(5000);
      const q = curlJson("GET", `${BASE}/tasks/${id}`);
      const d = q?.data || {};
      if (d.status === "completed") {
        url = d?.result?.images?.[0]?.url?.[0];
        break;
      }
      if (d.status === "failed") throw new Error("任务失败");
    }
    if (!url) throw new Error("轮询超时");
    curlDownload(url, outPng);
    return outPng;
  }

  return { repaint };
}

// ============================================================
// 绿/红图 → 64×64 网格(绿=0 可走,红=1 挡)
// 复用 walkgrid-all9.mjs / repaint-walkgrid.mjs 的下采样逻辑(阈值等价)。
// ============================================================
async function greenRedToGrid(pngPath) {
  const meta = await sharp(readFileSync(pngPath)).metadata();
  const W = meta.width,
    H = meta.height;
  const { data, info } = await sharp(readFileSync(pngPath))
    .resize(W, H, { fit: "fill" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const ch = info.channels;
  const grn = new Int32Array(GU * GU),
    cnt = new Int32Array(GU * GU);
  for (let y = 0; y < H; y++) {
    const gy = Math.min(GU - 1, ((y * GU) / H) | 0);
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * ch;
      const gi = gy * GU + Math.min(GU - 1, ((x * GU) / W) | 0);
      cnt[gi]++;
      // 绿多数判定:G 通道显著大于 R 且够亮(与既有脚本一致)。
      if (data[i + 1] > data[i] && data[i + 1] > 90) grn[gi]++;
    }
  }
  const grid = [];
  for (let gy = 0; gy < GU; gy++) {
    const row = [];
    for (let gx = 0; gx < GU; gx++) {
      const gi = gy * GU + gx;
      row.push(grn[gi] / (cnt[gi] || 1) >= 0.45 ? 0 : 1); // 绿多数 → 0 可走,否则 1 挡
    }
    grid.push(row);
  }
  return grid;
}

// ============================================================
// fake 模式:从 tile 亮度做确定性绿/红近似,直接产 64×64 网格。
// 亮 → 可走(0);暗 → 挡(1)。四周一圈强制为挡,保证有明确边界。
// ============================================================
async function fakeGridFromTile(pngPath) {
  const meta = await sharp(readFileSync(pngPath)).metadata();
  const W = meta.width,
    H = meta.height;
  const { data, info } = await sharp(readFileSync(pngPath))
    .resize(W, H, { fit: "fill" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const ch = info.channels;
  const lum = new Float64Array(GU * GU),
    cnt = new Int32Array(GU * GU);
  for (let y = 0; y < H; y++) {
    const gy = Math.min(GU - 1, ((y * GU) / H) | 0);
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * ch;
      const gi = gy * GU + Math.min(GU - 1, ((x * GU) / W) | 0);
      cnt[gi]++;
      lum[gi] += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
  }
  const grid = [];
  for (let gy = 0; gy < GU; gy++) {
    const row = [];
    for (let gx = 0; gx < GU; gx++) {
      const gi = gy * GU + gx;
      const avg = lum[gi] / (cnt[gi] || 1);
      // 四周一圈挡;内部按亮度阈值(>=110 亮→可走 0,否则挡 1)。
      const edge = gy === 0 || gx === 0 || gy === GU - 1 || gx === GU - 1;
      row.push(edge ? 1 : avg >= 110 ? 0 : 1);
    }
    grid.push(row);
  }
  return grid;
}

// ============================================================
// fixGrid — 逐格连通修复(抄自 fix-pertile-connectivity.mjs,纯算法等价)。
// 每格所有可走区(0)必须连到该格最大可走块;BFS 凿开孤岛入口(1→0)。
// ============================================================
function fixGrid(grid, N) {
  const comps = () => {
    const c = Array.from({ length: N }, () => new Array(N).fill(-1));
    let n = 0;
    const sz = [];
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        if (grid[y][x] !== 0 || c[y][x] !== -1) continue;
        const id = n++;
        let s = 0;
        const q = [[x, y]];
        c[y][x] = id;
        while (q.length) {
          const [cx, cy] = q.pop();
          s++;
          for (const [dx, dy] of N4) {
            const nx = cx + dx,
              ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
            if (grid[ny][nx] === 0 && c[ny][nx] === -1) {
              c[ny][nx] = id;
              q.push([nx, ny]);
            }
          }
        }
        sz.push(s);
      }
    return { c, sz, n };
  };
  const before = comps().n;
  let carved = 0;
  for (let guard = 0; guard < 400; guard++) {
    const { c, sz, n } = comps();
    if (n <= 1) break;
    let main = 0;
    for (let i = 1; i < sz.length; i++) if (sz[i] > sz[main]) main = i;
    let seed = null;
    for (let y = 0; y < N && !seed; y++)
      for (let x = 0; x < N; x++) {
        if (c[y][x] >= 0 && c[y][x] !== main) {
          seed = [x, y];
          break;
        }
      }
    if (!seed) break;
    const prev = new Map();
    const key = (x, y) => y * N + x;
    prev.set(key(seed[0], seed[1]), -1);
    const q = [seed];
    let qi = 0,
      tgt = null;
    while (qi < q.length) {
      const [x, y] = q[qi++];
      if (c[y][x] === main) {
        tgt = [x, y];
        break;
      }
      for (const [dx, dy] of N4) {
        const nx = x + dx,
          ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
        const k = key(nx, ny);
        if (prev.has(k)) continue;
        prev.set(k, key(x, y));
        q.push([nx, ny]);
      }
    }
    if (!tgt) break;
    let ck = key(tgt[0], tgt[1]);
    while (ck !== -1 && ck !== undefined) {
      const x = ck % N,
        y = (ck - x) / N;
      if (grid[y][x] === 1) {
        grid[y][x] = 0;
        carved++;
      }
      ck = prev.get(ck);
    }
  }
  return { before, after: comps().n, carved };
}

// 自检:单格可走(0)连通块数量(应为 0 或 1)。
function countWalkComponents(grid, N) {
  const seen = Array.from({ length: N }, () => new Array(N).fill(false));
  let n = 0;
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      if (grid[y][x] !== 0 || seen[y][x]) continue;
      n++;
      const q = [[x, y]];
      seen[y][x] = true;
      while (q.length) {
        const [cx, cy] = q.pop();
        for (const [dx, dy] of N4) {
          const nx = cx + dx,
            ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
          if (grid[ny][nx] === 0 && !seen[ny][nx]) {
            seen[ny][nx] = true;
            q.push([nx, ny]);
          }
        }
      }
    }
  return n;
}

// ============================================================
// 主流程
// ============================================================
export async function runCollision({ runDir }) {
  if (!runDir) throw new Error("runCollision: 缺少 runDir");
  const fake = process.env.WORLDGEN_FAKE === "1";

  const designPath = join(runDir, "world-design.json");
  if (!existsSync(designPath)) throw new Error(`缺少 ${designPath}`);
  const design = JSON.parse(readFileSync(designPath, "utf8"));
  const cols = Number(design.gridCols);
  const rows = Number(design.gridRows);
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1)
    throw new Error(`world-design.json 的 gridCols/gridRows 非法: ${cols}×${rows}`);

  const tilesDir = join(runDir, "tiles");
  const walkRoot = join(runDir, "walk");
  mkdirSync(walkRoot, { recursive: true });

  const apimart = fake ? null : makeApimart(runDir);
  const results = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cellKey = `cell_${r}_${c}`;
      const tilePng = join(tilesDir, `${cellKey}.png`);
      if (!existsSync(tilePng)) {
        console.warn(`[collision] 跳过 ${cellKey}:缺少 ${tilePng}`);
        continue;
      }
      const cellOut = join(walkRoot, cellKey);
      mkdirSync(cellOut, { recursive: true });

      let grid;
      if (fake) {
        grid = await fakeGridFromTile(tilePng);
      } else {
        console.log(`[collision] ${cellKey} apimart 重绘…`);
        const tileBuf = await sharp(readFileSync(tilePng)).png().toBuffer();
        const repaintPng = join(cellOut, "_repaint.png");
        await apimart.repaint(tileBuf, repaintPng);
        grid = await greenRedToGrid(repaintPng);
      }

      // 逐格连通修复。
      const fix = fixGrid(grid, GU);
      const comps = countWalkComponents(grid, GU);
      const walk = grid.flat().filter((v) => v === 0).length;

      writeFileSync(
        join(cellOut, "05-walkable-grid.json"),
        JSON.stringify({ gridWidth: GU, gridHeight: GU, grid }),
      );

      results.push({ cellKey, comps, walk, ...fix });
      console.log(
        `  ${cellKey}: 连通块 ${fix.before}→${fix.after} (自检=${comps}), 凿开 ${fix.carved} 格, 可走 ${((walk / (GU * GU)) * 100) | 0}%`,
      );
    }
  }

  console.log(`[collision] ✓ 共 ${results.length} 格 → ${walkRoot}/cell_R_C/05-walkable-grid.json`);
  return { runDir, cols, rows, cells: results };
}

// ============================================================
// CLI
// ============================================================
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const runDir = process.argv[2];
  if (!runDir) {
    console.error("用法: node generators/worldgen/collision.mjs <runDir>");
    process.exit(1);
  }
  runCollision({ runDir }).catch((e) => {
    console.error("✗ " + (e?.message || e));
    process.exit(1);
  });
}
