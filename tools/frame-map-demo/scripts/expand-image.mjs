// 用真实 Demo 对一张给定图片做「中心图 → 四向扩展 → 生成 overlap 模板 + 布局截图」。
// 纯 Demo 能力（几何 + 模板合成），不调用任何 AI/网络。用法：
//   node tools/frame-map-demo/scripts/expand-image.mjs "<图片绝对路径>" [outSubdir]
// 从仓库根运行（playwright 从根 node_modules 解析）。需先 npm --prefix tools/frame-map-demo run build。

import { chromium } from "playwright";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, basename, extname } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";

const __dirname = dirname(fileURLToPath(import.meta.url));
const TOOL = join(__dirname, "..");
const PORT = 5310;
const URL_BASE = `http://localhost:${PORT}`;

const imgPath = process.argv[2];
if (!imgPath) { console.error("用法: node expand-image.mjs <图片路径> [outSubdir]"); process.exit(1); }
const outDir = join(TOOL, "demo-output", process.argv[3] || "expand-image");
mkdirSync(join(outDir, "overlap-templates"), { recursive: true });

const mime = extname(imgPath).toLowerCase() === ".jpg" || extname(imgPath).toLowerCase() === ".jpeg" ? "image/jpeg" : "image/png";
const dataUrl = `data:${mime};base64,${readFileSync(imgPath).toString("base64")}`;

function waitServer(timeoutMs = 30000) {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get(URL_BASE + "/", (r) => { r.destroy(); resolve(); });
      req.on("error", () => { if (Date.now() - t0 > timeoutMs) reject(new Error("server timeout")); else setTimeout(tick, 300); });
    };
    tick();
  });
}
function saveDataUrlPng(du, file) { writeFileSync(file, Buffer.from(du.split(",")[1], "base64")); }
function killServer(child) {
  try { if (child?.pid) spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { shell: true }); } catch {}
  try { // 端口兜底
    const out = spawnSync("netstat", ["-ano"], { shell: true, encoding: "utf8" }).stdout || "";
    for (const line of out.split(/\r?\n/)) { const m = line.match(/:5310\s+.*LISTENING\s+(\d+)/); if (m) spawnSync("taskkill", ["/pid", m[1], "/f"], { shell: true }); }
  } catch {}
}

const server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort"], { cwd: TOOL, shell: true, stdio: "ignore" });
let browser;
try {
  await waitServer();
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(URL_BASE + "/");
  await page.waitForFunction(() => !!window.__demo, null, { timeout: 20000 });

  // 1) 上传中心图
  await page.evaluate((du) => window.__demo.setCenterImage(du), dataUrl);
  await page.waitForFunction(() => window.__demo.state()?.tiles?.length >= 1);
  const unit = await page.evaluate(() => window.__demo.state().tiles.find((t) => t.id === "0,0"));
  console.log(`[expand] 中心图载入 -> tile ${unit.id}`);

  // 2) 四向扩展（生成 4 个空 tile）
  const dirs = ["up", "down", "left", "right"];
  const added = [];
  for (const d of dirs) {
    const id = await page.evaluate((dd) => window.__demo.expand("0,0", dd), d);
    if (id) { added.push({ d, id }); await page.waitForFunction((tid) => window.__demo.state().tiles.some((t) => t.id === tid), id); }
  }
  console.log(`[expand] 已创建空扩展 tile:`, added.map((a) => `${a.d}=${a.id}`).join(", "));

  // 3) 每个空 tile 的 overlap 模板（应含中心图相应边的 ~15% 重叠条，其余透明）
  for (const a of added) {
    const du = await page.evaluate((tid) => window.__demo.templateDataUrl(tid), a.id);
    if (du) {
      const f = join(outDir, "overlap-templates", `map_tile_${a.id.replace(/,/g, "_")}_overlap_template.png`);
      saveDataUrlPng(du, f);
      console.log(`[expand] 模板已存: ${a.d} -> ${basename(f)}`);
    }
  }

  // 4) 布局截图（中心 + 四个空邻居框）
  await page.evaluate(() => window.__demo.fitAll());
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(outDir, "layout.png") });

  // 5) 也存一份仅中心的拼接图（此刻只有中心完成）+ 项目 JSON
  const stitch = await page.evaluate(() => window.__demo.stitchDataUrl());
  if (stitch) saveDataUrlPng(stitch, join(outDir, "stitched-center-only.png"));
  writeFileSync(join(outDir, "map-stitch-project.json"), await page.evaluate(() => window.__demo.projectJson()));

  console.log(`[expand] 完成 -> ${outDir}`);
  console.log(`[expand] tiles=${(await page.evaluate(() => window.__demo.state().tiles.length))}, 空扩展 tile=${added.length}`);
} finally {
  if (browser) await browser.close();
  killServer(server);
}
