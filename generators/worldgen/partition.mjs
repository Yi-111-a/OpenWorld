// 新链路 C · v9 分区解析器:解析 gpt-image-2 产出的「四色语义标注图」(semantic.png)。
//   绿 #00FF00 = 可走 | 红 #FF0000 = 挡 | 黄虚线 = 地图分区线 | 黄实心圆点 = 传送点(成对)
// 产出:
//   partition.json  { regions:[{id,area,bbox,seed}], portals:[{a:{region,x,y},b:{region,x,y}}], size:{W,H} }
//   region-labels.png(每区一色的调试图)、_partition_overlay.png(叠在干净美术图上的验收图)
// 纯代码、零 API。黄点是主信号;"分区线∩绿色走廊"自动补 portal 作兜底。
//   node generators/worldgen/partition.mjs <runDir> [artPath]
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { readFileSync, writeFileSync, existsSync } from "fs";
const __dirname = dirname(fileURLToPath(import.meta.url));
const sharp = (await import("sharp")).default;

// —— 像素分类阈值(容忍模型输出的非纯色) ——
function classify(r, g, b) {
  if (r > 170 && g > 170 && b < 140) return 3; // 黄(线/点)
  if (g > 120 && g > r * 1.3 && g > b * 1.3) return 1; // 绿=可走
  if (r > 120 && r > g * 1.3 && r > b * 1.3) return 2; // 红=挡
  return 0; // 其它(当挡处理)
}

const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const N8 = [...N4, [1, 1], [1, -1], [-1, 1], [-1, -1]];

// 连通块标记(mask: Uint8Array,1=目标)。返回 {labels:Int32Array, comps:[{id,area,minX,minY,maxX,maxY,cx,cy}]}
function components(mask, W, H, conn = N8) {
  const labels = new Int32Array(W * H).fill(-1);
  const comps = [];
  for (let i = 0; i < W * H; i++) {
    if (!mask[i] || labels[i] !== -1) continue;
    const id = comps.length;
    let area = 0, minX = W, minY = H, maxX = 0, maxY = 0, sx = 0, sy = 0;
    const q = [i]; labels[i] = id;
    while (q.length) {
      const p = q.pop(); area++;
      const x = p % W, y = (p / W) | 0;
      sx += x; sy += y;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      for (const [dx, dy] of conn) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const np = ny * W + nx;
        if (mask[np] && labels[np] === -1) { labels[np] = id; q.push(np); }
      }
    }
    comps.push({ id, area, minX, minY, maxX, maxY, cx: sx / area, cy: sy / area });
  }
  return { labels, comps };
}

function dilate(mask, W, H, r) {
  let cur = mask;
  for (let it = 0; it < r; it++) {
    const next = new Uint8Array(cur);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (cur[y * W + x]) continue;
      for (const [dx, dy] of N8) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        if (cur[ny * W + nx]) { next[y * W + x] = 1; break; }
      }
    }
    cur = next;
  }
  return cur;
}

export async function runPartition({ runDir, artPath }) {
  const semPath = join(runDir, "semantic.png");
  if (!existsSync(semPath)) throw new Error(`缺少 ${semPath}`);
  const { data, info } = await sharp(readFileSync(semPath)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, ch = info.channels;

  // 1) 像素分类
  const walk = new Uint8Array(W * H); // 绿
  const yellow = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const c = classify(data[i * ch], data[i * ch + 1], data[i * ch + 2]);
    if (c === 1) walk[i] = 1;
    else if (c === 3) yellow[i] = 1;
  }

  // 2+3) 虚线短划与圆点形状无法可靠区分(实测 124 块误判)→ 改为:黄色**全部**当分区墙,
  //      膨胀补虚线断口;portal 后面完全靠"墙∩绿色走廊"的切口自动检测(圆点恰好加粗切口,更易检出)。
  const { comps: yComps } = components(yellow, W, H);
  const wall = dilate(yellow, W, H, Math.max(6, Math.round(W / 100))); // 断口≈虚线间距,宁大勿漏

  // 4) flood-fill 分区:非线区域的连通块 = 候选区域;吞并小碎块(并入相邻最大区)。
  const free = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) free[i] = wall[i] ? 0 : 1;
  let { labels: rLabels, comps: rComps } = components(free, W, H, N4);
  const MIN_AREA = (W * H) * 0.02; // <2% 的碎块吞并
  const bigIds = rComps.filter((c) => c.area >= MIN_AREA).map((c) => c.id);
  // 小块/线体归属:逐像素向最近大区扩散(简单 BFS 从大区向外生长占领)。
  const owner = new Int32Array(W * H).fill(-1);
  const q = [];
  for (let i = 0; i < W * H; i++) {
    if (rLabels[i] >= 0 && bigIds.includes(rLabels[i])) { owner[i] = rLabels[i]; q.push(i); }
  }
  let qi = 0;
  while (qi < q.length) {
    const p = q[qi++]; const x = p % W, y = (p / W) | 0;
    for (const [dx, dy] of N4) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const np = ny * W + nx;
      if (owner[np] === -1) { owner[np] = owner[p]; q.push(np); }
    }
  }
  // 重新计算每区 bbox/面积(owner 全覆盖)。
  const regMap = new Map();
  for (const id of bigIds) regMap.set(id, { id, area: 0, minX: W, minY: H, maxX: 0, maxY: 0 });
  for (let i = 0; i < W * H; i++) {
    const o = owner[i]; if (o === -1 || !regMap.has(o)) continue;
    const R = regMap.get(o); R.area++;
    const x = i % W, y = (i / W) | 0;
    if (x < R.minX) R.minX = x; if (x > R.maxX) R.maxX = x;
    if (y < R.minY) R.minY = y; if (y > R.maxY) R.maxY = y;
  }
  const regions = [...regMap.values()].sort((a, b) => b.area - a.area);
  const regIndex = new Map(regions.map((r, i) => [r.id, i])); // 排名做最终 regionId

  // 5) portal 自动检测:分区墙∩绿色走廊 = 切口;每个切口在两侧不同区的绿色上各取一点成对。
  //    (模型画的黄点把切口加粗,恰好提升检出;不再依赖点/线形状区分。)
  const portals = [];
  const cutMask = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    if (!wall[y * W + x]) continue;
    let g = 0;
    for (const [dx, dy] of N4) if (walk[(y + dy) * W + (x + dx)]) g++;
    if (g >= 1) cutMask[y * W + x] = 1;
  }
  const { comps: cuts } = components(cutMask, W, H);
  let autoAdded = 0;
  for (const cut of cuts.sort((a, b) => b.area - a.area)) {
    if (cut.area < 24) continue; // 太小不算路口
    const near = portals.some((p) =>
      Math.hypot(p.a.x - cut.cx, p.a.y - cut.cy) < 60 || Math.hypot(p.b.x - cut.cx, p.b.y - cut.cy) < 60);
    if (near) continue; // 同一路口的相邻切块去重
    // 从切口质心向外找两侧「不同区」的绿色点
    let pa = null, pb = null;
    for (let rad = 4; rad <= 40 && (!pa || !pb); rad += 2) {
      for (let ang = 0; ang < 16; ang++) {
        const x = Math.round(cut.cx + rad * Math.cos((ang / 16) * 2 * Math.PI));
        const y = Math.round(cut.cy + rad * Math.sin((ang / 16) * 2 * Math.PI));
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const p = y * W + x;
        if (!walk[p] || wall[p] || owner[p] === -1) continue;
        const reg = owner[p];
        if (!pa) pa = { reg, x, y };
        else if (!pb && reg !== pa.reg) pb = { reg, x, y };
      }
    }
    if (pa && pb) {
      portals.push({ a: { region: regIndex.get(pa.reg), x: pa.x, y: pa.y }, b: { region: regIndex.get(pb.reg), x: pb.x, y: pb.y }, auto: true });
      autoAdded++;
    }
  }

  // 7) 输出 partition.json + 调试图
  const out = {
    size: { W, H },
    regions: regions.map((r, i) => ({ id: i, area: r.area, bbox: { minX: r.minX, minY: r.minY, maxX: r.maxX, maxY: r.maxY } })),
    portals,
    stats: { portalCuts: autoAdded, yellowComps: yComps.length },
  };
  writeFileSync(join(runDir, "partition.json"), JSON.stringify(out, null, 2));

  // owner 图存成 raw(供 build 阶段裁剪用)
  writeFileSync(join(runDir, "region-owner.bin"), Buffer.from(new Int32Array(owner.map((o) => (o === -1 ? -1 : regIndex.get(o)))).buffer));

  // 每区随机色调试图
  const palette = [[230, 80, 80], [80, 160, 230], [90, 200, 120], [230, 180, 70], [180, 110, 220], [70, 210, 210], [240, 130, 180], [150, 150, 90], [120, 220, 60], [220, 100, 40]];
  const dbg = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const o = owner[i] === -1 ? -1 : regIndex.get(owner[i]);
    const col = o === -1 ? [20, 20, 20] : palette[o % palette.length];
    dbg[i * 3] = col[0]; dbg[i * 3 + 1] = col[1]; dbg[i * 3 + 2] = col[2];
  }
  await sharp(dbg, { raw: { width: W, height: H, channels: 3 } }).png().toFile(join(runDir, "region-labels.png"));

  // 叠加验收图:干净美术 + 区域半透明色 + 分区线 + portal 点对连线
  if (artPath && existsSync(artPath)) {
    const P = 1400;
    const art = await sharp(readFileSync(artPath)).resize(P, P).png().toBuffer();
    const tint = await sharp(dbg, { raw: { width: W, height: H, channels: 3 } }).resize(P, P, { kernel: "nearest" }).ensureAlpha(0.30).png().toBuffer();
    const s = P / W;
    const svgParts = [];
    for (const p of portals) {
      const c = p.auto ? "#ff8800" : "#ffee00";
      svgParts.push(`<line x1="${p.a.x * s}" y1="${p.a.y * s}" x2="${p.b.x * s}" y2="${p.b.y * s}" stroke="${c}" stroke-width="3"/>`);
      for (const e of [p.a, p.b]) svgParts.push(`<circle cx="${e.x * s}" cy="${e.y * s}" r="8" fill="${c}" stroke="#000" stroke-width="2"/>`);
    }
    out.regions.forEach((r, i) => {
      const cx = (r.bbox.minX + r.bbox.maxX) / 2 * s, cy = (r.bbox.minY + r.bbox.maxY) / 2 * s;
      svgParts.push(`<text x="${cx}" y="${cy}" font-size="44" font-family="sans-serif" font-weight="bold" fill="#fff" stroke="#000" stroke-width="3" paint-order="stroke" text-anchor="middle">R${i}</text>`);
    });
    const svg = Buffer.from(`<svg width="${P}" height="${P}" xmlns="http://www.w3.org/2000/svg">${svgParts.join("")}</svg>`);
    await sharp(art).composite([{ input: tint }, { input: svg }]).png().toFile(join(runDir, "_partition_overlay.png"));
  }

  console.log(`[partition] 区域=${out.regions.length}(面积占比 ${out.regions.map((r) => ((r.area / (W * H)) * 100).toFixed(0) + "%").join("/")})`);
  console.log(`[partition] portal(切口自动检测)=${portals.length}`);
  return out;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const runDir = process.argv[2];
  const artPath = process.argv[3] || join(runDir, "../daguanyuan-chainC-v8/stitched.png");
  if (!runDir) { console.error("用法: node generators/worldgen/partition.mjs <runDir> [artPath]"); process.exit(1); }
  runPartition({ runDir, artPath }).catch((e) => { console.error("✗ partition 失败:", e.message); process.exit(1); });
}
