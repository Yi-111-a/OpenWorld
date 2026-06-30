import { chromium } from "@playwright/test";
const SHOT="evidence/phase-11/artifacts/ingame";
const b=await chromium.launch({headless:true,args:["--use-gl=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"]});
const p=await b.newPage({viewport:{width:1280,height:800}});
await p.goto("http://localhost:3200/",{waitUntil:"domcontentloaded",timeout:30000});
await p.waitForSelector("canvas",{timeout:30000});
await p.waitForFunction(()=>(window.__WX_SCENE__?.getCharacters?.()||[]).length>0,undefined,{timeout:30000});
await p.waitForTimeout(3500);
const info=await p.evaluate(()=>{
  const s=window.__WX_SCENE__;
  const cs=s.getCharacters();
  return { cam:s.cameraScroll(), chars: cs.map(c=>({name:c.name,wx:Math.round(c.worldX),wy:Math.round(c.worldY),sx:Math.round(c.screenX),sy:Math.round(c.screenY)})) };
});
console.log("CAM", JSON.stringify(info.cam));
console.log("CHARS", JSON.stringify(info.chars,null,0));
// full screenshot
await p.screenshot({path:SHOT+"/diag-full.png"});
// clip around first char screen pos
const c=info.chars[0];
if(c){ const x=Math.max(0,Math.min(1080,c.sx-100)), y=Math.max(0,Math.min(600,c.sy-100));
  await p.screenshot({path:SHOT+"/diag-clip.png", clip:{x,y,width:200,height:200}}); console.log("clip around", c.name, c.sx, c.sy); }
await b.close();
