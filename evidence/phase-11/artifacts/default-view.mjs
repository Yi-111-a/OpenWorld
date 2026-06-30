import { chromium } from "@playwright/test";
const SHOT="evidence/phase-11/artifacts/ingame";
const b=await chromium.launch({headless:true,args:["--use-gl=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"]});
const p=await b.newPage({viewport:{width:1280,height:800}});
await p.goto("http://localhost:3200/",{waitUntil:"domcontentloaded",timeout:30000});
await p.waitForSelector("canvas",{timeout:30000});
await p.waitForFunction(()=>(window.__WX_SCENE__?.getCharacters?.()||[]).length>0,undefined,{timeout:30000});
await p.waitForTimeout(1500); // quick, before wandering
const info=await p.evaluate(()=>{const cs=window.__WX_SCENE__.getCharacters();const inView=cs.filter(c=>c.screenX>0&&c.screenX<1280&&c.screenY>60&&c.screenY<780);return{map:window.__WX_MAP__.activeMapId,total:cs.length,inView:inView.length,sample:cs.slice(0,6).map(c=>({n:c.name,sx:Math.round(c.screenX),sy:Math.round(c.screenY)}))};});
console.log(JSON.stringify(info));
await p.screenshot({path:SHOT+"/default-crowd.png"});
await b.close();
