import { chromium } from "playwright";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
let chars = -1;
p.on("console", (m) => { const t = m.text(); const mm = t.match(/Got characters:\s*(\d+)/); if (mm) chars = +mm[1]; if (/error/i.test(t)) console.log("[err]", t.slice(0, 120)); });
await p.goto("http://localhost:3200/", { waitUntil: "networkidle" }).catch(() => {});
await wait(4000);
// 点右上角"播放"按钮启动模拟(▶,速度簇最左),坐标近似
await p.mouse.click(1178, 42).catch(() => {});
await wait(1500);
// 兜底:再点一次 ×1 旁的播放/或按空格恢复
await p.keyboard.press("Space").catch(() => {});
await wait(12000); // 等 NPC 生成 + tick
await p.screenshot({ path: "output/worlds/daguanyuan-play/_shot_running.png" });
console.log("running shot saved; last Got-characters:", chars);
await b.close();
