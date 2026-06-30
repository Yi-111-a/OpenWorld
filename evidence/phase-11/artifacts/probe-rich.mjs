import { buildGridLayout, validateContentDensity, scoreWorldPlayability, T } from "../../../generators/map/src/grid-world.mjs";
const design = { worldName:"北宋汴京", cells:[
 {row:0,col:0,area:"官署前街",kind:"temple",connects:["E","S"]},
 {row:0,col:1,area:"御街市集",kind:"market",connects:["W","E","S"]},
 {row:0,col:2,area:"樊楼酒肆",kind:"commercial",connects:["W","S"]},
 {row:1,col:0,area:"金明池",kind:"garden",connects:["N","E","S"]},
 {row:1,col:1,area:"州桥夜市",kind:"market",connects:["N","S","E","W"]},
 {row:1,col:2,area:"铁匠工坊",kind:"workshop",connects:["N","W","S"]},
 {row:2,col:0,area:"汴河码头",kind:"port",connects:["N","E"]},
 {row:2,col:1,area:"居民坊",kind:"residential",connects:["N","W","E"]},
 {row:2,col:2,area:"艮岳园林",kind:"palace",connects:["N","W"]},
]};
const L = buildGridLayout(design, { rich:true, seed:271828 });
const v = validateContentDensity(L);
const sc = scoreWorldPlayability(L);
console.log("density ok=", v.ok, "| blocked=", (L.blockedRatio*100).toFixed(0)+"%", "| playability ok=", sc.ok, "min=", sc.minScore, "mean=", sc.meanScore);
if (sc.failing.length) console.log("FAILING:", sc.failing);
for (const p of L.plans) {
  // count interior furniture tiles in this cell
  const ox=p.col*64, oy=p.row*64; const present=new Set();
  for (let y=0;y<64;y++) for (let x=0;x<64;x++) present.add(L.grid[oy+y][ox+x]);
  const has = (t)=>present.has(t)?"✓":" ";
  console.log(`(${p.row},${p.col}) ${p.kind.padEnd(12)} B=${p.counts.buildings} L=${p.counts.largeBuildings} int=${p.counts.visibleInteriors} stall=${p.counts.stalls} | bed${has(T.BED)} counter${has(T.COUNTER)} forge${has(T.FORGE)} anvil${has(T.ANVIL)} shelf${has(T.SHELF)} table${has(T.TABLE)} fb=${(p.fallbacksApplied||[]).join(",")}`);
}
