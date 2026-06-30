import { buildGridLayout, PALETTE } from "../../generators/map/src/grid-world.mjs";
import { encodePng } from "../../generators/map/src/multi-map-runner.mjs";
import { writeFileSync, readFileSync } from "fs";
const design=JSON.parse(readFileSync("output/bianjing-grid/design.json","utf8"));
const L=buildGridLayout(design,{rich:true,seed:design.seed||271828});
const [R,C]=process.argv[2].split(",").map(Number), TS=24, blk=L.blk, W=blk*TS;
const buf=Buffer.alloc(W*W*4); const ox=C*blk, oy=R*blk;
for(let y=0;y<blk;y++)for(let x=0;x<blk;x++){const col=PALETTE[L.grid[oy+y][ox+x]]||[255,0,255];for(let dy=0;dy<TS;dy++)for(let dx=0;dx<TS;dx++){const i=((y*TS+dy)*W+(x*TS+dx))*4;buf[i]=col[0];buf[i+1]=col[1];buf[i+2]=col[2];buf[i+3]=255;}}
writeFileSync(process.argv[3],encodePng(W,W,buf)); console.log("cell",R,C,"->",process.argv[3]);
