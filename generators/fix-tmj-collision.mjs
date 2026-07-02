// 用每格的 05-walkable-grid.json(我们的可走网格)重写该格 TMJ 的 collision 图层——客户端玩家碰撞读的是它。
// 0=可走→0;1=阻挡→blockedGid(沿用该层已有的非0 gid,无则用1)。原地改 daguanyuan-play。
//   node generators/fix-tmj-collision.mjs
import { fileURLToPath } from "url";
import { dirname, join } from "path";
const __dirname = dirname(fileURLToPath(import.meta.url));
const { readFileSync, writeFileSync, readdirSync } = await import("fs");
const MAPDIR = join(__dirname, "../output/worlds/daguanyuan-play/map");

let total = 0;
for (const cell of readdirSync(MAPDIR)) {
  const dir = join(MAPDIR, cell);
  let tmjPath, wgPath;
  try { tmjPath = join(dir, "06-final.tmj"); wgPath = join(dir, "05-walkable-grid.json"); readFileSync(tmjPath); readFileSync(wgPath); }
  catch { continue; }
  const tmj = JSON.parse(readFileSync(tmjPath, "utf8"));
  const wg = JSON.parse(readFileSync(wgPath, "utf8"));
  const col = tmj.layers.find((l) => l.name === "collision" && l.type === "tilelayer");
  if (!col) { console.log(`  ${cell}: 无 collision 层,跳过`); continue; }
  const W = tmj.width, H = tmj.height;
  if (wg.gridWidth !== W || wg.gridHeight !== H) { console.log(`  ${cell}: 尺寸不符 tmj ${W}x${H} vs wg ${wg.gridWidth}x${wg.gridHeight},跳过`); continue; }
  const blockedGid = (col.data || []).find((v) => v !== 0) || 1; // 沿用已有阻挡 gid
  const data = new Array(W * H);
  let nz = 0;
  for (let gy = 0; gy < H; gy++) for (let gx = 0; gx < W; gx++) { const b = wg.grid[gy][gx] === 1; data[gy * W + gx] = b ? blockedGid : 0; if (b) nz++; }
  col.data = data;
  writeFileSync(tmjPath, JSON.stringify(tmj));
  total++;
  console.log(`  ${cell}: collision 重写,阻挡 ${nz}/${W * H} (${(nz / (W * H) * 100) | 0}%),gid=${blockedGid}`);
}
console.log(`[fix-tmj] ✓ 重写 ${total} 格 collision 图层。客户端刷新页面即生效。`);
