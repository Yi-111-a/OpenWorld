import { chromium } from "@playwright/test";
const SHOT="evidence/phase-11/artifacts/ingame";
const b=await chromium.launch({headless:true,args:["--use-gl=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"]});
const p=await b.newPage({viewport:{width:1280,height:800}});
await p.goto("http://localhost:3200/",{waitUntil:"domcontentloaded",timeout:30000});
await p.waitForSelector("canvas",{timeout:30000});
await p.waitForFunction(()=>(window.__WX_SCENE__?.getCharacters?.()||[]).length>0,undefined,{timeout:30000});
await p.waitForTimeout(3000);
const before=await p.evaluate(()=>{const s=window.__WX_SCENE__,c=s.getCharacters()[0];return{cam:s.cameraScroll(),c:{name:c.name,wx:Math.round(c.worldX),wy:Math.round(c.worldY),sx:Math.round(c.screenX),sy:Math.round(c.screenY)}};});
console.log("BEFORE possess:", JSON.stringify(before));
// possess
const id=await p.evaluate(()=>{const c=window.__WX_SCENE__.getCharacters()[0];window.__WX_SCENE__.controlById(c.id);return c.id;});
await p.getByTestId("control-active").waitFor({state:"visible",timeout:6000}).catch(()=>{});
await p.waitForTimeout(2500);
const after=await p.evaluate(()=>{const s=window.__WX_SCENE__,c=s.getCharacters().find(x=>x.id===window.__WX_CONTROL__?.id)||s.getCharacters()[0];return{cam:s.cameraScroll(),c:{name:c.name,wx:Math.round(c.worldX),wy:Math.round(c.worldY),sx:Math.round(c.screenX),sy:Math.round(c.screenY)}};});
console.log("AFTER possess:", JSON.stringify(after));
await p.screenshot({path:SHOT+"/possess-full.png"});
const sx=after.c.sx, sy=after.c.sy;
if(sx>=0&&sx<=1280&&sy>=0&&sy<=800){
  const x=Math.max(0,Math.min(1080,sx-100)), y=Math.max(0,Math.min(600,sy-130));
  await p.screenshot({path:SHOT+"/possess-clip.png", clip:{x,y,width:220,height:260}});
  console.log("CLIPPED at", sx, sy);
} else console.log("char still off-screen", sx, sy);
await b.close();
