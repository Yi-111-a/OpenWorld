import { chromium } from "@playwright/test";
const SHOT="evidence/phase-11/artifacts/ingame";
const b=await chromium.launch({headless:true,args:["--use-gl=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"]});
const p=await b.newPage({viewport:{width:1280,height:800}});
await p.goto("http://localhost:3200/",{waitUntil:"domcontentloaded",timeout:30000});
await p.waitForSelector("canvas",{timeout:30000});
await p.waitForFunction(()=>(window.__WX_SCENE__?.getCharacters?.()||[]).length>0,undefined,{timeout:30000});
await p.waitForTimeout(2500);
console.log("MAP", (await p.evaluate(()=>window.__WX_MAP__.activeMapId)), "bgSrc", await p.evaluate(()=>window.__OWX__?.backgroundSource ?? "n/a"));
await p.screenshot({path:SHOT+"/bianjing-default.png"});
// pan up to reveal center+NPCs
const box=await p.locator("canvas").first().boundingBox(); const cx=box.x+box.width/2, cy=box.y+box.height/2;
await p.mouse.move(cx,cy); await p.mouse.down(); for(let i=0;i<8;i++){await p.mouse.move(cx,cy+(i+1)*26);await p.waitForTimeout(30);} await p.mouse.up();
await p.waitForTimeout(800);
await p.screenshot({path:SHOT+"/bianjing-panned.png"});
console.log("inView", await p.evaluate(()=>(window.__WX_SCENE__.getCharacters()).filter(c=>c.screenX>0&&c.screenX<1280&&c.screenY>60&&c.screenY<780).length));
await b.close();
