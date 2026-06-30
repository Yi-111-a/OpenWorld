import { chromium } from "@playwright/test";
const SHOT="evidence/phase-12/jiafu"; const sleep=(p,ms)=>p.waitForTimeout(ms);
const b=await chromium.launch({headless:true,args:["--use-gl=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"]});
const page=await b.newPage({viewport:{width:1280,height:800}});
try{
  await page.goto("http://localhost:3200/",{waitUntil:"domcontentloaded",timeout:30000});
  await page.waitForSelector("canvas",{timeout:30000});
  await page.waitForFunction(()=>(window.__WX_SCENE__?.getCharacters?.()||[]).length>0,undefined,{timeout:30000});
  await sleep(page,4500);
  const info=await page.evaluate(()=>{const s=window.__WX_SCENE__;const cs=s.getCharacters();return{map:window.__WX_MAP__?.activeMapId,chars:cs.map(c=>({name:c.name,wx:Math.round(c.worldX),wy:Math.round(c.worldY),sx:Math.round(c.screenX),sy:Math.round(c.screenY)}))};});
  console.log("MAP",info.map,"CHARS",JSON.stringify(info.chars));
  await page.screenshot({path:SHOT+"/01-courtyard.png"});
  // possess + a small move to confirm scale + walkability inside courtyard
  const c=info.chars[0]; if(c){ await page.evaluate(()=>{const s=window.__WX_SCENE__;s.controlById(s.getCharacters()[0].id);}); await page.getByTestId("control-active").waitFor({state:"visible",timeout:6000}).catch(()=>{}); }
  await page.keyboard.down("ArrowLeft"); await sleep(page,600); await page.keyboard.up("ArrowLeft");
  await page.screenshot({path:SHOT+"/02-moved.png"});
  console.log("DONE", JSON.stringify(await page.evaluate(()=>window.__WX_CONTROL__??null)));
}catch(e){console.log("ERR:",e.message);await page.screenshot({path:SHOT+"/error.png"}).catch(()=>{});}
await b.close();
