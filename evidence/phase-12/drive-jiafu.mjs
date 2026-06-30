import { chromium } from "@playwright/test";
const SHOT="evidence/phase-12/jiafu"; const sleep=(p,ms)=>p.waitForTimeout(ms);
const ctrl=(p)=>p.evaluate(()=>window.__WX_CONTROL__??null);
const b=await chromium.launch({headless:true,args:["--use-gl=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"]});
const page=await b.newPage({viewport:{width:1280,height:800}});
async function move(key,ms){await page.keyboard.down(key);await sleep(page,ms);await page.keyboard.up(key);}
try{
  await page.goto("http://localhost:3200/",{waitUntil:"domcontentloaded",timeout:30000});
  await page.waitForSelector("canvas",{timeout:30000});
  await page.waitForFunction(()=>(window.__WX_SCENE__?.getCharacters?.()||[]).length>0,undefined,{timeout:30000});
  await sleep(page,3500);
  // possess
  if(!(await ctrl(page))){ await page.evaluate(()=>{const s=window.__WX_SCENE__;s.controlById(s.getCharacters()[0].id);}); await page.getByTestId("control-active").waitFor({state:"visible",timeout:6000}).catch(()=>{}); }
  console.log("start", JSON.stringify(await ctrl(page)));
  // drive toward 荣禧堂 compound (courtyard ~792,232; gate ~792,392). Go up + right.
  for(let i=0;i<6;i++){ await move("ArrowUp",700); await move("ArrowRight",350); }
  console.log("after climb", JSON.stringify(await ctrl(page)));
  await page.screenshot({path:SHOT+"/03-near-compound.png"});
  await move("ArrowUp",900);
  console.log("end", JSON.stringify(await ctrl(page)));
  await page.screenshot({path:SHOT+"/04-at-compound.png"});
}catch(e){console.log("ERR:",e.message);await page.screenshot({path:SHOT+"/error.png"}).catch(()=>{});}
await b.close();
