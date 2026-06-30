import { chromium } from "@playwright/test";
const SHOT = "evidence/phase-11/artifacts/ingame";
const sleep=(p,ms)=>p.waitForTimeout(ms);
const map=(p)=>p.evaluate(()=>window.__WX_MAP__??null);
const chars=(p)=>p.evaluate(()=>(window.__WX_SCENE__?.getCharacters?.()||[]).map(c=>({id:c.id,name:c.name})));
const ctrl=(p)=>p.evaluate(()=>window.__WX_CONTROL__??null);
const readyChars=(p)=>p.waitForFunction(()=>(window.__WX_SCENE__?.getCharacters?.()||[]).length>0,undefined,{timeout:30000}).catch(()=>{});
async function possess(p){ if(await ctrl(p)) return await ctrl(p); const cs=await chars(p); if(!cs.length) return null;
  await p.evaluate((id)=>window.__WX_SCENE__.controlById(id), cs[0].id);
  await p.getByTestId("control-active").waitFor({state:"visible",timeout:6000}).catch(()=>{}); return ctrl(p); }
async function move(p,key,ms){ await p.keyboard.down(key); await sleep(p,ms); await p.keyboard.up(key); }
async function travel(p,mapId){
  await possess(p);
  await p.getByTestId("world-map-toggle").dispatchEvent("click");
  const node=p.getByTestId(`world-map-node-${mapId}`);
  await node.waitFor({state:"visible",timeout:6000});
  await node.dispatchEvent("click");
  await p.waitForFunction((m)=>window.__WX_MAP__?.activeMapId===m, mapId, {timeout:25000});
  await p.waitForSelector("canvas",{timeout:30000}); await readyChars(p); await sleep(p,3800);
}
const b=await chromium.launch({headless:true,args:["--use-gl=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"]});
const page=await b.newPage({viewport:{width:1280,height:800}});
try{
  await page.goto("http://localhost:3200/",{waitUntil:"domcontentloaded",timeout:30000});
  await page.waitForSelector("canvas",{timeout:30000}); await readyChars(page); await sleep(page,3800);
  await possess(page); await page.screenshot({path:SHOT+"/01-courtyard.png"});
  await move(page,"ArrowDown",700); await move(page,"ArrowLeft",600);
  await page.screenshot({path:SHOT+"/02-courtyard-moved.png"});
  await travel(page,"cell_0_1"); console.log("at", (await map(page)).activeMapId, "chars", (await chars(page)).length);
  await page.screenshot({path:SHOT+"/03-market-plaza.png"});
  await travel(page,"cell_1_1"); console.log("at", (await map(page)).activeMapId);
  await possess(page); await move(page,"ArrowRight",600);
  await page.screenshot({path:SHOT+"/04-night-market.png"});
  await travel(page,"cell_1_0"); console.log("at", (await map(page)).activeMapId);
  await page.screenshot({path:SHOT+"/05-lake.png"});
  console.log("DONE");
}catch(e){ console.log("ERR:",e.message); await page.screenshot({path:SHOT+"/error.png"}).catch(()=>{}); }
await b.close();
