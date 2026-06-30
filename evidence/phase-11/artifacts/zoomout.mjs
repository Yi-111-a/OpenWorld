import { chromium } from "@playwright/test";
const SHOT="evidence/phase-11/artifacts/ingame";
const b=await chromium.launch({headless:true,args:["--use-gl=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"]});
const p=await b.newPage({viewport:{width:1280,height:800}});
await p.goto("http://localhost:3200/",{waitUntil:"domcontentloaded",timeout:30000});
await p.waitForSelector("canvas",{timeout:30000});
await p.waitForFunction(()=>(window.__WX_SCENE__?.getCharacters?.()||[]).length>0,undefined,{timeout:30000});
await p.waitForTimeout(2500);
// zoom out via wheel over canvas center
const box = await p.locator("canvas").first().boundingBox();
const cx = box.x+box.width/2, cy = box.y+box.height/2;
await p.mouse.move(cx, cy);
for(let i=0;i<8;i++){ await p.mouse.wheel(0, 300); await p.waitForTimeout(120); }
await p.waitForTimeout(1500);
const info = await p.evaluate(()=>{const s=window.__WX_SCENE__;const c=s.getCharacters()[0];return{zoomCam:s.cameraScroll(),c:{name:c.name,wx:Math.round(c.worldX),wy:Math.round(c.worldY),sx:Math.round(c.screenX),sy:Math.round(c.screenY)}};});
console.log("after zoomout:", JSON.stringify(info));
await p.screenshot({path:SHOT+"/zoomout.png"});
console.log("shot saved");
await b.close();
