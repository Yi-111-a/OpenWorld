import { chromium } from "playwright";
import http from "node:http";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function up(url, t = 40000) { const t0 = Date.now(); for (;;) { try { await new Promise((res, rej) => { const q = http.get(url, (r) => { r.destroy(); res(); }); q.on("error", rej); }); return; } catch { if (Date.now() - t0 > t) throw new Error("client not up"); await wait(800); } } }
await up("http://localhost:3200/");
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
p.on("console", (m) => { const t = m.text(); if (/error|world|map|npc|character/i.test(t)) console.log("[page]", t.slice(0, 140)); });
await p.goto("http://localhost:3200/", { waitUntil: "networkidle" }).catch(() => {});
await wait(4000);
await p.screenshot({ path: "output/worlds/daguanyuan-play/_shot_landing.png" });
console.log("landing shot saved");
// 试着进入游戏:找常见的"进入/开始/加载/播放"按钮点一下
const labels = ["进入", "开始", "加载", "播放", "Play", "Start", "Enter", "载入", "选择", "确定", "上帝", "God"];
for (const lb of labels) { const el = p.getByText(new RegExp(lb, "i")).first(); if (await el.count().catch(() => 0)) { await el.click({ timeout: 1500 }).catch(() => {}); await wait(1500); } }
await wait(4000);
await p.screenshot({ path: "output/worlds/daguanyuan-play/_shot_game.png" });
const canvas = await p.locator("canvas").count().catch(() => 0);
console.log("canvas count:", canvas);
await b.close();
console.log("done");
