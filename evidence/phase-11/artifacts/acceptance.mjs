import { readFileSync, existsSync } from "fs";
import { writeGridWorld } from "../../../generators/map/src/grid-world-bundle.mjs";
import { buildGridLayout, scoreWorldPlayability, T } from "../../../generators/map/src/grid-world.mjs";
const design = JSON.parse(readFileSync("evidence/phase-11/artifacts/bianjing-rich.json", "utf8"));
const OUT = "output/grid-world";
const { worldConfig, maps, mapGraph } = writeGridWorld(design, OUT);
const L = buildGridLayout(design, { rich: true, seed: design.seed });
const sc = scoreWorldPlayability(L);

const tilesOf = (r, c) => { const ox=c*64, oy=r*64, s=new Set(); for(let y=0;y<64;y++)for(let x=0;x<64;x++)s.add(L.grid[oy+y][ox+x]); return s; };
const planAt = (r,c)=>L.plans.find(p=>p.row===r&&p.col===c);
let tilesWithBuilding=0, tilesWithInterior=0, marketStallsMax=0;
const flags={blacksmithEquip:false, shopCounterShelf:false, homeBedTable:false};
for(const p of L.plans){
  if((p.counts.buildings||0)>0) tilesWithBuilding++;
  if((p.counts.visibleInteriors||0)>0) tilesWithInterior++;
  if(["market"].includes(p.kind)) marketStallsMax=Math.max(marketStallsMax, p.counts.stalls||0);
  const t=tilesOf(p.row,p.col);
  if(p.kind==="workshop" && t.has(T.FORGE) && t.has(T.ANVIL)) flags.blacksmithEquip=true;
  if(["commercial","market","port"].includes(p.kind) && t.has(T.COUNTER) && t.has(T.SHELF)) flags.shopCounterShelf=true;
  if(p.kind==="residential" && t.has(T.BED) && t.has(T.TABLE)) flags.homeBedTable=true;
}
// NPC not baked: bundle has no characters in world.json maps; characters dir empty.
const npcNotInBackground = existsSync(OUT+"/config/characters/characters-index.json") && JSON.parse(readFileSync(OUT+"/config/characters/characters-index.json","utf8")).length===0;
const portalReachable = sc.perCell.every(p=>p.portalConnectivity===1);

console.log("=== 验收 (北宋汴京 九宫格 rich bundle) ===");
const chk=(name,ok,val)=>console.log(`${ok?"✓":"✗"} ${name}: ${val}`);
chk("商业格摊位 ≥6", marketStallsMax>=6, marketStallsMax);
chk("≥5 格有建筑", tilesWithBuilding>=5, tilesWithBuilding+"/9");
chk("≥3 格有可见内饰", tilesWithInterior>=3, tilesWithInterior+"/9");
chk("铁匠铺有炉+砧", flags.blacksmithEquip, flags.blacksmithEquip);
chk("商店有柜台+货架", flags.shopCounterShelf, flags.shopCounterShelf);
chk("民居有床+桌", flags.homeBedTable, flags.homeBedTable);
chk("无大面积空地(playability ok)", sc.ok, "min="+sc.minScore+" mean="+sc.meanScore);
chk("9 图可切换(mapGraph 双向)", maps.length===9 && mapGraph.length===24, maps.length+"图/"+mapGraph.length+"边");
chk("所有 portal 可达", portalReachable, portalReachable);
chk("NPC 不在背景图(characters 由运行时生成)", npcNotInBackground, npcNotInBackground);
console.log("bundle ->", OUT);
