import { chromium } from "@playwright/test";
const SHOT = "evidence/phase-11/artifacts/ingame";
const browser = await chromium.launch({ headless: true, args:["--use-gl=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
try {
  await page.goto("http://localhost:3200/", { waitUntil:"domcontentloaded", timeout:30000 });
  await page.waitForSelector("canvas", { timeout:30000 });
  await page.waitForTimeout(4000);
  const info = await page.evaluate(()=>({
    map: window.__WX_MAP__ ?? null,
    chars: (window.__WX_SCENE__?.getCharacters?.()||[]).map(c=>({id:c.id,name:c.name,x:Math.round(c.worldX),y:Math.round(c.worldY)})),
  }));
  console.log("MAP:", JSON.stringify(info.map));
  console.log("CHARS:", JSON.stringify(info.chars));
  await page.screenshot({ path: SHOT+"/01-initial.png" });
  console.log("shot ok");
} catch(e){ console.log("ERR:", e.message); }
await browser.close();
