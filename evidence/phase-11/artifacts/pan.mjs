import { chromium } from "@playwright/test";
const SHOT="evidence/phase-11/artifacts/ingame";
const b=await chromium.launch({headless:true,args:["--use-gl=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"]});
const p=await b.newPage({viewport:{width:1280,height:800}});
await p.goto("http://localhost:3200/",{waitUntil:"domcontentloaded",timeout:30000});
await p.waitForSelector("canvas",{timeout:30000});
await p.waitForFunction(()=>(window.__WX_SCENE__?.getCharacters?.()||[]).length>0,undefined,{timeout:30000});
await p.waitForTimeout(1200);
const box=await p.locator("canvas").first().boundingBox();
const cx=box.x+box.width/2, cy=box.y+box.height/2;
// drag-pan downward → view moves up → reveals NPCs above
await p.mouse.move(cx,cy); await p.mouse.down();
for(let i=0;i<10;i++){ await p.mouse.move(cx, cy+ (i+1)*28); await p.waitForTimeout(30); }
await p.mouse.up();
await p.waitForTimeout(800);
const info=await p.evaluate(()=>{const cs=window.__WX_SCENE__.getCharacters();const v=cs.filter(c=>c.screenX>0&&c.screenX<1280&&c.screenY>60&&c.screenY<780);return{inView:v.length,total:cs.length,vs:v.slice(0,8).map(c=>({n:c.name,x:Math.round(c.screenX),y:Math.round(c.screenY)}))};});
console.log(JSON.stringify(info));
await p.screenshot({path:SHOT+"/panned-crowd.png"});
// tight clip on first in-view char
const c=info.vs[0];
if(c){const x=Math.max(0,Math.min(1180,c.x-90)),y=Math.max(0,Math.min(680,c.y-140));await p.screenshot({path:SHOT+"/person-clip.png",clip:{x,y,width:180,height:240}});console.log("clip on",c.n);}
await b.close();
