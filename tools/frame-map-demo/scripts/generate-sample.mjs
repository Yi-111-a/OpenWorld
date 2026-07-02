// Playwright acceptance harness for the frame-map-demo infinite map-expansion app.
// Run from repo root:  node tools/frame-map-demo/scripts/generate-sample.mjs
// Serves the built app via `vite preview`, drives window.__demo through the spec §九
// acceptance scenario, and writes demo-output/ artifacts. Kills the server on exit.

import { chromium } from "playwright";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import http from "node:http";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TOOL_DIR = path.resolve(__dirname, "..");
const OUT_DIR = path.join(TOOL_DIR, "demo-output");
const SHOTS_DIR = path.join(OUT_DIR, "screenshots");
const TPL_DIR = path.join(OUT_DIR, "overlap-templates");
const PORT = 5310;
const BASE = `http://localhost:${PORT}/`;

function log(...a) { console.log("[harness]", ...a); }
function fail(msg) { throw new Error("ACCEPTANCE FAILURE: " + msg); }

function mkdirp(d) { fs.mkdirSync(d, { recursive: true }); }
function saveDataUrl(dataUrl, filePath) {
  if (!dataUrl) fail("null dataUrl for " + filePath);
  const b64 = dataUrl.replace(/^data:[^;]+;base64,/, "");
  const buf = Buffer.from(b64, "base64");
  fs.writeFileSync(filePath, buf);
  return buf.length;
}

function httpOk(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => { res.resume(); resolve(res.statusCode === 200); });
    req.on("error", () => resolve(false));
    req.setTimeout(2000, () => { req.destroy(); resolve(false); });
  });
}

async function waitForServer(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    if (await httpOk(url)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

// Wait until __demo.state() satisfies predicate.
async function waitState(page, predSrc, label) {
  await page.waitForFunction(
    (src) => {
      const d = window.__demo; if (!d) return false;
      const st = d.state(); if (!st) return false;
      // eslint-disable-next-line no-new-func
      return new Function("st", "return (" + src + ")")(st);
    },
    predSrc,
    { timeout: 15000 }
  ).catch((e) => fail(`waitState timed out (${label}): ${e.message}`));
}

async function main() {
  mkdirp(OUT_DIR); mkdirp(SHOTS_DIR); mkdirp(TPL_DIR);

  // ---- spawn vite preview ----
  const viteBin = path.resolve(TOOL_DIR, "../../node_modules/.bin/vite" + (process.platform === "win32" ? ".cmd" : ""));
  log("spawning vite preview:", viteBin);
  const server = spawn(viteBin, ["preview", "--port", String(PORT), "--strictPort"], {
    cwd: TOOL_DIR, stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32",
  });
  server.stdout.on("data", (d) => process.stdout.write("[vite] " + d));
  server.stderr.on("data", (d) => process.stderr.write("[vite-err] " + d));

  let killed = false;
  const killServer = () => {
    if (killed) return; killed = true;
    try {
      if (process.platform === "win32") {
        // Kill the spawned shell tree (blocking so we don't exit before it lands)...
        if (server.pid) spawnSync("taskkill", ["/pid", String(server.pid), "/t", "/f"], { stdio: "ignore" });
        // ...then a port-based fallback in case the node child outlived the shell wrapper.
        const q = spawnSync("cmd", ["/c", `netstat -ano | findstr :${PORT} | findstr LISTENING`], { encoding: "utf8" });
        const pids = new Set();
        for (const line of (q.stdout || "").split(/\r?\n/)) {
          const m = line.trim().match(/\s(\d+)\s*$/);
          if (m) pids.add(m[1]);
        }
        for (const pid of pids) spawnSync("taskkill", ["/pid", pid, "/f"], { stdio: "ignore" });
      } else { server.kill("SIGTERM"); }
    } catch { /* ignore */ }
  };

  let browser;
  try {
    log("waiting for server...");
    if (!(await waitForServer(BASE))) fail("server did not become ready at " + BASE);
    log("server ready");

    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.on("console", (m) => { if (m.type() === "error") console.log("[page-console-error]", m.text()); });
    page.on("pageerror", (e) => console.log("[page-error]", e.message));

    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.waitForFunction(() => !!window.__demo, null, { timeout: 15000 });
    log("__demo ready");

    // ---- Step 1: center image ----
    await page.evaluate(async () => {
      const url = await window.__demo.makeTestTile("C", 210);
      await window.__demo.setCenterImage(url);
    });
    await waitState(page, "st.tiles.some(t=>t.id==='0,0' && t.status==='complete')", "center complete");
    await page.evaluate(() => window.__demo.fitAll());
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOTS_DIR, "01-center.png") });
    log("step1 center done");

    // ---- Step 2: expand RIGHT, save its overlap template ----
    const rightId = await page.evaluate(() => window.__demo.expand("0,0", "right"));
    if (!rightId) fail("expand right returned null");
    await waitState(page, `st.tiles.some(t=>t.id===${JSON.stringify(rightId)})`, "right added");
    log("rightId =", rightId);
    const rightTpl = await page.evaluate((id) => window.__demo.templateDataUrl(id), rightId);
    const rightTplFile = path.join(TPL_DIR, `map_tile_${rightId.replace(/,/g, "_")}_overlap_template.png`);
    const rTplSz = saveDataUrl(rightTpl, rightTplFile);
    log("right template saved", rTplSz, "bytes");

    // ---- Step 3: fill rightId, screenshot ----
    await page.evaluate(async (id) => { const u = await window.__demo.makeTestTile("R", 30); await window.__demo.setTileImage(id, u); }, rightId);
    await waitState(page, `st.tiles.some(t=>t.id===${JSON.stringify(rightId)} && t.status==='complete')`, "right complete");
    await page.evaluate(() => window.__demo.fitAll());
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SHOTS_DIR, "02-right-filled.png") });
    log("step3 right filled");

    // ---- Step 4: from rightId expand RIGHT again + fill ----
    const right2Id = await page.evaluate((id) => window.__demo.expand(id, "right"), rightId);
    if (!right2Id) fail("expand right from rightId returned null");
    await waitState(page, `st.tiles.some(t=>t.id===${JSON.stringify(right2Id)})`, "right2 added");
    await page.evaluate(async (id) => { const u = await window.__demo.makeTestTile("R2", 45); await window.__demo.setTileImage(id, u); }, right2Id);
    await waitState(page, `st.tiles.some(t=>t.id===${JSON.stringify(right2Id)} && t.status==='complete')`, "right2 complete");
    log("step4 right2 filled", right2Id);

    // ---- Step 5: from center expand DOWN + fill ----
    const downId = await page.evaluate(() => window.__demo.expand("0,0", "down"));
    if (!downId) fail("expand down returned null");
    await waitState(page, `st.tiles.some(t=>t.id===${JSON.stringify(downId)})`, "down added");
    await page.evaluate(async (id) => { const u = await window.__demo.makeTestTile("D", 120); await window.__demo.setTileImage(id, u); }, downId);
    await waitState(page, `st.tiles.some(t=>t.id===${JSON.stringify(downId)} && t.status==='complete')`, "down complete");
    log("step5 down filled", downId);

    // ---- Step 6: bottom-right corner: expand DOWN from rightId ----
    const cornerId = await page.evaluate((id) => window.__demo.expand(id, "down"), rightId);
    if (!cornerId) fail("expand down from rightId returned null (corner)");
    await waitState(page, `st.tiles.some(t=>t.id===${JSON.stringify(cornerId)})`, "corner added");
    log("cornerId =", cornerId);

    // ---- Step 7: assert neighborCount >= 2, save template, fill ----
    const cornerNeighbors = await page.evaluate((id) => window.__demo.neighborCount(id), cornerId);
    log("corner neighborCount =", cornerNeighbors);
    if (cornerNeighbors < 2) fail(`corner neighborCount ${cornerNeighbors} < 2`);
    const cornerTpl = await page.evaluate((id) => window.__demo.templateDataUrl(id), cornerId);
    const cornerTplFile = path.join(TPL_DIR, `map_tile_${cornerId.replace(/,/g, "_")}_overlap_template.png`);
    const cTplSz = saveDataUrl(cornerTpl, cornerTplFile);
    log("corner template saved", cTplSz, "bytes");
    await page.evaluate(async (id) => { const u = await window.__demo.makeTestTile("BR", 300); await window.__demo.setTileImage(id, u); }, cornerId);
    await waitState(page, `st.tiles.some(t=>t.id===${JSON.stringify(cornerId)} && t.status==='complete')`, "corner complete");
    log("step7 corner done");

    // ---- Step 8: build layout LARGER than 3x3 (>9 tiles) ----
    // expand left + up from center and fill
    const leftId = await page.evaluate(() => window.__demo.expand("0,0", "left"));
    await waitState(page, `st.tiles.some(t=>t.id===${JSON.stringify(leftId)})`, "left added");
    await page.evaluate(async (id) => { const u = await window.__demo.makeTestTile("L", 180); await window.__demo.setTileImage(id, u); }, leftId);
    await waitState(page, `st.tiles.some(t=>t.id===${JSON.stringify(leftId)} && t.status==='complete')`, "left complete");

    const upId = await page.evaluate(() => window.__demo.expand("0,0", "up"));
    await waitState(page, `st.tiles.some(t=>t.id===${JSON.stringify(upId)})`, "up added");
    await page.evaluate(async (id) => { const u = await window.__demo.makeTestTile("U", 90); await window.__demo.setTileImage(id, u); }, upId);
    await waitState(page, `st.tiles.some(t=>t.id===${JSON.stringify(upId)} && t.status==='complete')`, "up complete");

    // expandRing on the down tile and the left tile, fill everything they produce
    async function fillRing(originId, label) {
      const ring = await page.evaluate((id) => window.__demo.expandRing(id), originId);
      log(`expandRing(${label}) ->`, ring);
      for (const id of ring) {
        await waitState(page, `st.tiles.some(t=>t.id===${JSON.stringify(id)})`, "ring tile added " + id);
        await page.evaluate(async (tid) => { const u = await window.__demo.makeTestTile("*", 260); await window.__demo.setTileImage(tid, u); }, id);
        await waitState(page, `st.tiles.some(t=>t.id===${JSON.stringify(id)} && t.status==='complete')`, "ring tile complete " + id);
      }
      return ring;
    }
    await fillRing(downId, "down");
    await fillRing(leftId, "left");

    let count = await page.evaluate(() => window.__demo.state().tiles.length);
    log("tile count after ring fill =", count);
    if (count <= 9) fail(`tile count ${count} not > 9`);

    // ---- Step 9: at least one more OUTWARD ring beyond the first ----
    // expandRing on right2Id (an edge tile far from center) and fill.
    const ringOuter = await page.evaluate((id) => window.__demo.expandRing(id), right2Id);
    log("expandRing(right2) ->", ringOuter);
    for (const id of ringOuter) {
      await waitState(page, `st.tiles.some(t=>t.id===${JSON.stringify(id)})`, "outer tile added " + id);
      await page.evaluate(async (tid) => { const u = await window.__demo.makeTestTile("+", 20); await window.__demo.setTileImage(tid, u); }, id);
      await waitState(page, `st.tiles.some(t=>t.id===${JSON.stringify(id)} && t.status==='complete')`, "outer tile complete " + id);
    }
    count = await page.evaluate(() => window.__demo.state().tiles.length);
    log("tile count after outer ring =", count);

    await page.evaluate(() => window.__demo.fitAll());
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOTS_DIR, "03-expanded-grid.png") });
    log("step9 done, tiles =", count);

    // ---- Step 10: stitched PNG ----
    const stitch = await page.evaluate(() => window.__demo.stitchDataUrl());
    const stitchSz = saveDataUrl(stitch, path.join(OUT_DIR, "stitched-map.png"));
    log("stitched saved", stitchSz, "bytes");

    // ---- Step 11: project JSON + ZIP ----
    const projJson = await page.evaluate(() => window.__demo.projectJson());
    if (!projJson) fail("projectJson null");
    fs.writeFileSync(path.join(OUT_DIR, "map-stitch-project.json"), projJson);
    const zip = await page.evaluate(() => window.__demo.projectZipDataUrl());
    const zipSz = saveDataUrl(zip, path.join(OUT_DIR, "map-stitch-project.zip"));
    log("json + zip saved (zip", zipSz, "bytes)");

    // ---- Step 12: reimport verification ----
    const before = await page.evaluate(() => {
      const st = window.__demo.state();
      return { n: st.tiles.length, coords: st.tiles.slice(0, 6).map((t) => ({ id: t.id, x: t.x, y: t.y })) };
    });
    log("before reimport: N =", before.n);
    await page.evaluate((z) => window.__demo.importZipDataUrl(z), zip);
    await waitState(page, `st.tiles.length === ${before.n}`, "reimport tile count");
    const after = await page.evaluate(() => {
      const st = window.__demo.state();
      const m = {}; for (const t of st.tiles) m[t.id] = { x: t.x, y: t.y };
      return { n: st.tiles.length, map: m };
    });
    if (after.n !== before.n) fail(`reimport tile count ${after.n} !== ${before.n}`);
    for (const c of before.coords) {
      const a = after.map[c.id];
      if (!a) fail(`reimport missing tile ${c.id}`);
      if (a.x !== c.x || a.y !== c.y) fail(`reimport coord mismatch ${c.id}: (${a.x},${a.y}) vs (${c.x},${c.y})`);
    }
    log("reimport verification PASSED");
    await page.evaluate(() => window.__demo.fitAll());
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOTS_DIR, "04-reimported.png") });

    log("=== ALL STEPS PASSED ===");
    log("final tile count:", after.n);
    log("corner neighborCount:", cornerNeighbors);
  } finally {
    if (browser) await browser.close().catch(() => {});
    killServer();
  }
}

main().then(() => { log("done"); process.exit(0); }).catch((e) => { console.error(e); process.exitCode = 1; });
