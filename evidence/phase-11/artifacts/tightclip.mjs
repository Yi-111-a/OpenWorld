import { chromium } from "@playwright/test";
const SHOT="evidence/phase-11/artifacts/ingame";
const b=await chromium.launch({headless:true,args:["--use-gl=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"]});
const p=await b.newPage({viewport:{width:1280,height:800}});
await p.goto("http://localhost:3200/",{waitUntil:"domcontentloaded",timeout:30000});
await p.waitForSelector("canvas",{timeout:30000});
await p.waitForFunction(()=>(window.__WX_SCENE__?.getCharacters?.()||[]).length>0,undefined,{timeout:30000});
await p.waitForTimeout(2000);
const box=await p.locator("canvas").first().boundingBox();
await p.mouse.move(box.x+box.width/2, box.y+box.height/2);
for(let i=0;i<3;i++){ await p.mouse.wheel(0,300); await p.waitForTimeout(120); }
await p.waitForTimeout(1200);
const c=await p.evaluate(()=>{const x=window.__WX_SCENE__.getCharacters()[0];return{name:x.name,sx:Math.round(x.screenX),sy:Math.round(x.screenY)};});
console.log("char:", JSON.stringify(c));
if(c.sx>40&&c.sx<1240&&c.sy>40&&c.sy<760){
  const x=Math.max(0,Math.min(1180,c.sx-90)), y=Math.max(0,Math.min(700,c.sy-130));
  await p.screenshot({path:SHOT+"/sprite-clip.png", clip:{x,y,width:180,height:240}});
  console.log("clipped");
} else { await p.screenshot({path:SHOT+"/sprite-fallback.png"}); console.log("char at edge, full shot"); }
await b.close();
