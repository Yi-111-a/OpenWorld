import { placeInterior, buildingSizeForPreset, T } from "../../generators/map/src/grid-world.mjs";
// monkey-inspect by re-deriving reachability from returned data
function check(preset, sc, door){
  const s=buildingSizeForPreset(preset,sc,3);
  const r=placeInterior(preset,{w:s.w,h:s.h,sizeClass:sc},door,3);
  // rebuild solid set + flood from doorInner to see what's reachable
  const W=s.w,H=s.h; const solid=new Set();
  for(const p of r.placements) if(p.solid) for(let y=p.y;y<p.y+p.h;y++)for(let x=p.x;x<p.x+p.w;x++) solid.add(x+","+y);
  const di=r.doorInner; const walk=(x,y)=>x>=1&&y>=1&&x<=W-2&&y<=H-2&&!solid.has(x+","+y);
  const seen=new Set(); if(walk(di.x,di.y)){const q=[di];seen.add(di.x+","+di.y);while(q.length){const c=q.shift();for(const[nx,ny]of[[c.x+1,c.y],[c.x-1,c.y],[c.x,c.y+1],[c.x,c.y-1]])if(walk(nx,ny)&&!seen.has(nx+","+ny)){seen.add(nx+","+ny);q.push({x:nx,y:ny});}}}
  const actReach=r.activityCells.every(c=>seen.has(c.x+","+c.y));
  const actUnreach=r.activityCells.filter(c=>!seen.has(c.x+","+c.y));
  console.log(`${preset}/${sc} ${W}x${H} door${door}: ok=${r.ok} doorInner=${di.x},${di.y} walkDoor=${walk(di.x,di.y)} actReach=${actReach} unreach=${actUnreach.length} seen=${seen.size}`);
}
for(const d of ["N","S","E","W"]) check("house_basic","small",d);
for(const d of ["N","S"]) check("warehouse","medium",d);
