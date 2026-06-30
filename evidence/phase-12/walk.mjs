import { chromium } from "@playwright/test";
const SHOT="evidence/phase-12/ingame";
const sleep=(p,ms)=>p.waitForTimeout(ms);
const map=(p)=>p.evaluate(()=>window.__WX_MAP__??null);
const chars=(p)=>p.evaluate(()=>(window.__WX_SCENE__?.getCharacters?.()||[]).map(c=>({id:c.id,name:c.name})));
const ctrl=(p)=>p.evaluate(()=>window.__WX_CONTROL__??null);
const ready=(p)=>p.waitForFunction(()=>(window.__WX_SCENE__?.getCharacters?.()||[]).length>0,undefined,{timeout:30000}).catch(()=>{});
async function possess(p){ if(await ctrl(p))return; const cs=await chars(p); if(!cs.length)return; await p.evaluate(id=>window.__WX_SCENE__.controlById(id),cs[0].id); await p.getByTestId("control-active").waitFor({state:"visible",timeout:6000}).catch(()=>{}); }
async function travel(p,id){ await possess(p); await p.getByTestId("world-map-toggle").dispatchEvent("click"); const n=p.getByTestId(`world-map-node-${id}`); await n.waitFor({state:"visible",timeout:6000}); await n.dispatchEvent("click"); await p.waitForFunction(m=>window.__WX_MAP__?.activeMapId===m,id,{timeout:25000}); await p.waitForSelector("canvas",{timeout:30000}); await ready(p); await sleep(p,3500); }
const b=await chromium.launch({headless:true,args:["--use-gl=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"]});
const page=await b.newPage({viewport:{width:1280,height:800}});
try{
  await page.goto("http://localhost:3200/",{waitUntil:"domcontentloaded",timeout:30000});
  await page.waitForSelector("canvas",{timeout:30000}); await ready(page); await sleep(page,4000);
  console.log("MAP0",(await map(page)).activeMapId,"chars",(await chars(page)).length);
  await page.screenshot({path:SHOT+"/01-start.png"});
  await possess(page);
  await page.keyboard.down("ArrowDown"); await sleep(page,600); await page.keyboard.up("ArrowDown");
  await page.screenshot({path:SHOT+"/02-possess-move.png"});
  await travel(page,"cell_1_1"); console.log("at",(await map(page)).activeMapId);
  await page.screenshot({path:SHOT+"/03-market-center.png"});
  await travel(page,"cell_1_2"); console.log("at",(await map(page)).activeMapId);
  await page.screenshot({path:SHOT+"/04-workshop.png"});
  console.log("DONE");
}catch(e){console.log("ERR:",e.message); await page.screenshot({path:SHOT+"/error.png"}).catch(()=>{});}
await b.close();
