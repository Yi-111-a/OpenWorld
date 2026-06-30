import { placeInterior, buildingSizeForPreset, T } from "../../generators/map/src/grid-world.mjs";
for(const [preset,sc] of [["blacksmith","large"],["shop_general","medium"],["house_basic","small"],["inn_lobby","large"],["warehouse","medium"]]){
  const s=buildingSizeForPreset(preset,sc,3);
  for(const door of ["N","S","E","W"]){
    const r=placeInterior(preset,{w:s.w,h:s.h,sizeClass:sc},door,3);
    const tiles=r.placements.map(p=>Object.keys(T).find(k=>T[k]===p.tile)).join(",");
    console.log(`${preset}/${sc} ${s.w}x${s.h} door${door}: ok=${r.ok} placed=${r.placements.length} act=${r.activityCells.length} [${tiles}]`);
  }
}
