import { buildGridLayout, scoreWorldPlayability, T } from "../../generators/map/src/grid-world.mjs";
const D={worldName:"x",cells:[
 {row:0,col:0,kind:"market",connects:["E","S"]},{row:0,col:1,kind:"workshop",connects:["W","S"]},
 {row:1,col:0,kind:"residential",connects:["N","E"]},{row:1,col:1,kind:"temple",connects:["N","W"]}]};
const L=buildGridLayout(D,{rich:true,seed:7,n:2});
const sc=scoreWorldPlayability(L);
console.log("playability ok=",sc.ok,"mean=",sc.meanScore);
for(const p of sc.perCell) console.log(` (${p.id}) ${p.kind} cov=${(p.solidCoverage*100).toFixed(0)}% int=${(p.interestCellCoverage*100|0)}% bld=${p.buildingCount} ${p.issues.join(",")}`);
for(const p of L.plans){ const bs=(p.items||[]).filter(it=>it.kind==="building").map(it=>`${it.w}x${it.h}${it.interior?"i"+(it.furniture||[]).length:""}`); console.log(`  (${p.row},${p.col}) ${p.kind}: [${bs.join(" ")}]`); }
