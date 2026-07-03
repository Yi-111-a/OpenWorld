// 结构先行 demo:先确定性生成「语义结构网格」(碰撞真值),再让图像模型按结构出图。
// 所见即所走——碰撞不再靠事后绿红反推,而是先天与美术同源(openworld 姊妹项目哲学)。
//   node generators/worldgen/structure-first-demo.mjs [outDir] [seed]
// 产物:structure.json(语义网格+碰撞) control.png(语义控制图) art.png(AI 出图) _overlay.png(碰撞叠美术验证)
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { spawnSync } from "child_process";
import { readFileSync, writeFileSync, mkdirSync } from "fs";
const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, "../../.env") });
const sharp = (await import("sharp")).default;

const OUT = process.argv[2] || join(__dirname, "../../output/worldgen-runs/structure-first");
const SEED = Number(process.argv[3] || 42);
mkdirSync(OUT, { recursive: true });

const BASE = (process.env.APIMART_BASE_URL || "https://api.apimart.ai/v1").replace(/\/+$/, "");
const KEY = process.env.APIMART_API_KEY || "";
if (!KEY) { console.error("✗ 未设置 APIMART_API_KEY"); process.exit(1); }

// ============ ① 确定性结构生成(64×64 语义网格) ============
// 语义类:GROUND 空地/人行道 | ROAD 马路 | PLAZA 发光广场 | WALL 墙体 | FLOOR 室内地板 | DOOR 豁口 | PROP 障碍道具
// 碰撞:WALL/PROP = 挡;其余 = 可走。
const N = 64;
const C = { GROUND: 0, ROAD: 1, PLAZA: 2, WALL: 3, FLOOR: 4, DOOR: 5, PROP: 6 };
const WALKABLE = new Set([C.GROUND, C.ROAD, C.PLAZA, C.FLOOR, C.DOOR]);

function mulberry32(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rnd = mulberry32(SEED);
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));

function buildStructure() {
  const g = Array.from({ length: N }, () => new Array(N).fill(C.GROUND));
  const fill = (x0, y0, x1, y1, v) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (x >= 0 && y >= 0 && x < N && y < N) g[y][x] = v; };
  const at = (x, y) => (x >= 0 && y >= 0 && x < N && y < N ? g[y][x] : -1);

  // —— 路网:十字主路(6 宽,贯穿四缘=扩图接口) + 两条次级小巷(3 宽) → 6 个大小不一的街块 ——
  const mid = N / 2;
  fill(0, mid - 3, N - 1, mid + 2, C.ROAD);
  fill(mid - 3, 0, mid + 2, N - 1, C.ROAD);
  const alleyY = 14 + ri(0, 3);            // 上半横巷
  fill(mid + 3, alleyY, N - 1, alleyY + 2, C.ROAD);
  const alleyX = 14 + ri(0, 3);            // 左下竖巷
  fill(alleyX, mid + 3, alleyX + 2, N - 1, C.ROAD);
  // 中央发光广场 + 四角小广场斑块
  fill(mid - 4, mid - 4, mid + 3, mid + 3, C.PLAZA);

  // —— 建筑:每个街块塞一栋,含 L 形变体、内部隔墙分房、密集内饰 ——
  // 街块清单(留 2 格人行道)
  const blocks = [
    { x0: 3, y0: 3, x1: mid - 7, y1: mid - 7 },                    // 左上大块
    { x0: mid + 6, y0: 3, x1: N - 4, y1: alleyY - 3 },             // 右上上块
    { x0: mid + 6, y0: alleyY + 6, x1: N - 4, y1: mid - 7 },       // 右上下块
    { x0: 3, y0: mid + 6, x1: alleyX - 3, y1: N - 4 },             // 左下左块
    { x0: alleyX + 6, y0: mid + 6, x1: mid - 7, y1: N - 4 },       // 左下右块
    { x0: mid + 6, y0: mid + 6, x1: N - 4, y1: N - 4 },            // 右下大块
  ];

  function furnishRoom(rx0, ry0, rx1, ry1) {
    // 沿墙家具带(留出走道与豁口):四面墙内侧各铺一段 1 格深家具,段间留 2 格口
    const runs = [
      { x0: rx0, y0: ry0, x1: rx1, y1: ry0, dx: 1, dy: 0 },   // 上边
      { x0: rx0, y0: ry1, x1: rx1, y1: ry1, dx: 1, dy: 0 },   // 下边
      { x0: rx0, y0: ry0, x1: rx0, y1: ry1, dx: 0, dy: 1 },   // 左边
      { x0: rx1, y0: ry0, x1: rx1, y1: ry1, dx: 0, dy: 1 },   // 右边
    ];
    for (const r of runs) {
      if (rnd() < 0.35) continue; // 每面墙 65% 概率有家具带
      let x = r.x0, y = r.y0, seg = 0;
      while (x <= r.x1 && y <= r.y1) {
        // 只在紧邻该格的外侧是墙、且本格及两侧无 DOOR 时放(不堵门)
        let nearDoor = false;
        for (let dy2 = -1; dy2 <= 1 && !nearDoor; dy2++) for (let dx2 = -1; dx2 <= 1; dx2++) {
          if (at(x + dx2, y + dy2) === C.DOOR) nearDoor = true;
        }
        if (!nearDoor && at(x, y) === C.FLOOR) {
          if (seg < ri(2, 5)) { g[y][x] = C.PROP; seg++; }
          else seg = -2; // 留 2 格口
        }
        x += r.dx; y += r.dy;
      }
    }
    // 中央家具簇:按房间面积 1~3 个 2×1~3×2 块(桌台/床铺/货架岛)
    const area = (rx1 - rx0 + 1) * (ry1 - ry0 + 1);
    const clusters = Math.max(1, Math.min(3, (area / 30) | 0));
    for (let i = 0; i < clusters; i++) {
      const w = ri(2, 3), h = ri(1, 2);
      const px = ri(rx0 + 2, Math.max(rx0 + 2, rx1 - 1 - w));
      const py = ri(ry0 + 2, Math.max(ry0 + 2, ry1 - 1 - h));
      let clear = true;
      for (let y = py; y <= py + h - 1 && clear; y++) for (let x = px; x <= px + w - 1; x++) if (at(x, y) !== C.FLOOR) { clear = false; break; }
      if (clear) fill(px, py, px + w - 1, py + h - 1, C.PROP);
    }
  }

  // 小街块兜底:放不下正规建筑的块 → 小亭子门脸店(5×5+)或路边摊位堆,绝不留空。
  function fillSmallBlock(b) {
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
    if (bw >= 5 && bh >= 5) {
      // 亭子:紧凑墙圈 + 地板 + 1 门 + 1 件家具
      const kx0 = b.x0 + ri(0, Math.max(0, bw - 6)), ky0 = b.y0 + ri(0, Math.max(0, bh - 6));
      const kx1 = Math.min(b.x1, kx0 + ri(5, Math.min(7, bw))), ky1 = Math.min(b.y1, ky0 + ri(5, Math.min(7, bh)));
      fill(kx0, ky0, kx1, ky1, C.WALL);
      fill(kx0 + 1, ky0 + 1, kx1 - 1, ky1 - 1, C.FLOOR);
      const side = ri(0, 3);
      const doorPos = side < 2 ? ri(kx0 + 1, kx1 - 2) : ri(ky0 + 1, ky1 - 2);
      if (side === 0) { g[ky0][doorPos] = C.DOOR; g[ky0][doorPos + 1] = C.DOOR; }
      else if (side === 1) { g[ky1][doorPos] = C.DOOR; g[ky1][doorPos + 1] = C.DOOR; }
      else if (side === 2) { g[doorPos][kx0] = C.DOOR; g[doorPos + 1][kx0] = C.DOOR; }
      else { g[doorPos][kx1] = C.DOOR; g[doorPos + 1][kx1] = C.DOOR; }
      if (kx1 - kx0 >= 4 && ky1 - ky0 >= 4) g[ky0 + 2][kx0 + 2] = C.PROP; // 柜台
    } else if (bw >= 2 && bh >= 2) {
      // 摊位堆:2~3 个 PROP 小块
      for (let i = 0; i < ri(2, 3); i++) {
        const px = ri(b.x0, Math.max(b.x0, b.x1 - 1)), py = ri(b.y0, Math.max(b.y0, b.y1 - 1));
        if (at(px, py) === C.GROUND) g[py][px] = C.PROP;
      }
    }
  }

  for (const b of blocks) {
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
    if (bw < 10 || bh < 10) { fillSmallBlock(b); continue; }
    // 外框(随机内缩)
    const bx0 = b.x0 + ri(0, 2), by0 = b.y0 + ri(0, 2);
    const bx1 = b.x1 - ri(0, 2), by1 = b.y1 - ri(0, 2);
    fill(bx0, by0, bx1, by1, C.WALL);
    fill(bx0 + 1, by0 + 1, bx1 - 1, by1 - 1, C.FLOOR);
    // L 形变体:40% 概率咬掉一个角(咬掉区变回人行道)
    if (rnd() < 0.4 && bw > 14 && bh > 14) {
      const cw = ri(5, ((bx1 - bx0) / 2) | 0), ch = ri(5, ((by1 - by0) / 2) | 0);
      const corner = ri(0, 3);
      const [cx0, cy0, cx1, cy1] =
        corner === 0 ? [bx0, by0, bx0 + cw, by0 + ch] :
        corner === 1 ? [bx1 - cw, by0, bx1, by0 + ch] :
        corner === 2 ? [bx0, by1 - ch, bx0 + cw, by1] :
                       [bx1 - cw, by1 - ch, bx1, by1];
      fill(cx0, cy0, cx1, cy1, C.GROUND);
      // 重铺咬边墙
      for (let x = cx0; x <= cx1; x++) { if (at(x, cy0 - 1) === C.FLOOR) g[cy0 - 1][x] = C.WALL; if (at(x, cy1 + 1) === C.FLOOR) g[cy1 + 1][x] = C.WALL; }
      for (let y = cy0; y <= cy1; y++) { if (at(cx0 - 1, y) === C.FLOOR) g[y][cx0 - 1] = C.WALL; if (at(cx1 + 1, y) === C.FLOOR) g[y][cx1 + 1] = C.WALL; }
    }
    // 内部隔墙分房:横/竖各最多一道(房间 ≥5 格宽才切),隔墙上开 2 格白豁口
    const rooms = [];
    let splitX = -1, splitY = -1;
    if (bx1 - bx0 > 13 && rnd() < 0.8) {
      splitX = ri(bx0 + 6, bx1 - 6);
      for (let y = by0; y <= by1; y++) if (at(splitX, y) === C.FLOOR) g[y][splitX] = C.WALL;
      const dy = ri(by0 + 2, by1 - 3);
      if (at(splitX, dy) === C.WALL) g[dy][splitX] = C.DOOR;
      if (at(splitX, dy + 1) === C.WALL) g[dy + 1][splitX] = C.DOOR;
    }
    if (by1 - by0 > 13 && rnd() < 0.6) {
      splitY = ri(by0 + 6, by1 - 6);
      for (let x = bx0; x <= bx1; x++) if (at(x, splitY) === C.FLOOR) g[splitY][x] = C.WALL;
      const dx = ri(bx0 + 2, bx1 - 3);
      if (at(dx, splitY) === C.WALL) g[splitY][dx] = C.DOOR;
      if (at(dx + 1, splitY) === C.WALL) g[splitY][dx + 1] = C.DOOR;
    }
    // 朝街外豁口:2~3 个(至少一个朝主路方向),每个 3 格宽
    const doors = ri(2, 3);
    const sides = ["N", "S", "W", "E"].sort(() => rnd() - 0.5);
    for (let d = 0; d < doors; d++) {
      const side = sides[d % 4];
      const w = 3;
      if (side === "N" || side === "S") {
        const y = side === "N" ? by0 : by1;
        const x = ri(bx0 + 2, bx1 - 2 - w);
        let ok = true; for (let i = 0; i < w; i++) if (at(x + i, y) !== C.WALL) ok = false;
        if (ok) for (let i = 0; i < w; i++) g[y][x + i] = C.DOOR;
      } else {
        const x = side === "W" ? bx0 : bx1;
        const y = ri(by0 + 2, by1 - 2 - w);
        let ok = true; for (let i = 0; i < w; i++) if (at(x, y + i) !== C.WALL) ok = false;
        if (ok) for (let i = 0; i < w; i++) g[y + i][x] = C.DOOR;
      }
    }
    // 各房间密集内饰
    const roomRects = [];
    const xs = splitX > 0 ? [[bx0 + 1, splitX - 1], [splitX + 1, bx1 - 1]] : [[bx0 + 1, bx1 - 1]];
    const ys = splitY > 0 ? [[by0 + 1, splitY - 1], [splitY + 1, by1 - 1]] : [[by0 + 1, by1 - 1]];
    for (const [rx0, rx1] of xs) for (const [ry0, ry1] of ys) roomRects.push([rx0, ry0, rx1, ry1]);
    for (const [rx0, ry0, rx1, ry1] of roomRects) {
      if (rx1 - rx0 >= 3 && ry1 - ry0 >= 3) furnishRoom(rx0, ry0, rx1, ry1);
    }
  }

  // —— 街头道具:成排贩卖机/设备箱(贴建筑外墙)、散布垃圾堆、路边停车位车辆(2×3) ——
  let rows = 0, guard = 0;
  while (rows < ri(4, 6) && guard++ < 300) {
    const x = ri(2, N - 5), y = ri(2, N - 5);
    if (at(x, y) !== C.GROUND) continue;
    // 贴墙成排(旁边一格是墙)
    const nearWall = at(x, y - 1) === C.WALL || at(x, y + 1) === C.WALL || at(x - 1, y) === C.WALL || at(x + 1, y) === C.WALL;
    if (!nearWall) continue;
    let nearDoor = false;
    for (let dy = -2; dy <= 2 && !nearDoor; dy++) for (let dx = -2; dx <= 2; dx++) if (at(x + dx, y + dy) === C.DOOR) nearDoor = true;
    if (nearDoor) continue;
    const len = ri(2, 4);
    const horiz = at(x, y - 1) === C.WALL || at(x, y + 1) === C.WALL;
    let ok = true;
    for (let i = 0; i < len; i++) if (at(horiz ? x + i : x, horiz ? y : y + i) !== C.GROUND) ok = false;
    if (!ok) continue;
    for (let i = 0; i < len; i++) g[horiz ? y : y + i][horiz ? x + i : x] = C.PROP;
    rows++;
  }
  // 路边车辆(马路边缘的 3×2 块)与散件
  let cars = 0; guard = 0;
  while (cars < ri(2, 4) && guard++ < 200) {
    const horiz = rnd() < 0.5;
    const x = ri(3, N - 7), y = horiz ? (rnd() < 0.5 ? mid - 6 : mid + 4) : ri(3, N - 7);
    const xx = horiz ? x : (rnd() < 0.5 ? mid - 6 : mid + 4);
    const [px, py, w, h] = horiz ? [x, y, 3, 2] : [xx, y, 2, 3];
    let ok = true;
    for (let yy = py; yy < py + h; yy++) for (let xxx = px; xxx < px + w; xxx++) if (at(xxx, yy) !== C.GROUND) ok = false;
    if (!ok) continue;
    fill(px, py, px + w - 1, py + h - 1, C.PROP);
    cars++;
  }

  // —— 连通性保险:可走区 flood-fill,不连通的区域在隔墙上开豁口接回 ——
  const walkableAt = (x, y) => WALKABLE.has(at(x, y));
  const seen = Array.from({ length: N }, () => new Array(N).fill(false));
  // 从主路中心开始
  const q = [[mid, mid]]; seen[mid][mid] = true;
  while (q.length) {
    const [x, y] = q.pop();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= N || ny >= N || seen[ny][nx] || !walkableAt(nx, ny)) continue;
      seen[ny][nx] = true; q.push([nx, ny]);
    }
  }
  for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
    if (!walkableAt(x, y) || seen[y][x]) continue;
    // 未连通:找一格与"已连通区"仅隔一道墙的位置,把墙变 DOOR
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (at(x + dx, y + dy) === C.WALL && seen[y + dy * 2]?.[x + dx * 2]) {
        g[y + dy][x + dx] = C.DOOR;
        // 重新 flood 这个区域
        const q2 = [[x, y]]; seen[y][x] = true;
        while (q2.length) {
          const [x2, y2] = q2.pop();
          for (const [dx2, dy2] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x2 + dx2, ny = y2 + dy2;
            if (nx < 0 || ny < 0 || nx >= N || ny >= N || seen[ny][nx] || !walkableAt(nx, ny)) continue;
            seen[ny][nx] = true; q2.push([nx, ny]);
          }
        }
        break;
      }
    }
  }
  return g;
}

// ============ ② 语义控制图(纯色,nearest 放大) ============
const PALETTE = {
  [C.GROUND]: [96, 100, 112],   // 中灰 人行道/空地
  [C.ROAD]: [42, 44, 52],       // 深灰 沥青马路
  [C.PLAZA]: [138, 74, 168],    // 紫 发光广场
  [C.WALL]: [178, 52, 52],      // 砖红 墙体
  [C.FLOOR]: [214, 198, 160],   // 米色 室内地板
  [C.DOOR]: [255, 255, 255],    // 白 豁口(出入口)
  [C.PROP]: [255, 136, 0],      // 橙 障碍道具
};
async function renderControl(g) {
  const raw = Buffer.alloc(N * N * 3);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const [r, gg, b] = PALETTE[g[y][x]];
    const i = (y * N + x) * 3;
    raw[i] = r; raw[i + 1] = gg; raw[i + 2] = b;
  }
  return sharp(raw, { raw: { width: N, height: N, channels: 3 } }).resize(1024, 1024, { kernel: "nearest" }).png().toBuffer();
}

// ============ ③ 结构条件出图(gpt-image-2 img2img) ============
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sleepSync = (ms) => spawnSync(process.execPath, ["-e", `setTimeout(()=>{}, ${ms})`]);
function curlJson(method, url, body) {
  const args = ["-sS", "--retry", "2", "-m", "300", "-X", method, url, "-H", `Authorization: Bearer ${KEY}`, "-H", "Content-Type: application/json"];
  if (body) { const tmp = join(OUT, "_payload.json"); writeFileSync(tmp, JSON.stringify(body)); args.push("--data", `@${tmp}`); }
  for (let a = 1; a <= 4; a++) {
    const r = spawnSync("curl", args, { encoding: "utf8", maxBuffer: 1 << 28 });
    if (r.status === 0) { try { return JSON.parse(r.stdout); } catch {} }
    if (a < 4) sleepSync(3000);
  }
  throw new Error("curl 失败");
}

const PROMPT = [
  "参考图是本地图的「语义结构控制图」,它是结构权威,每种纯色的含义:",
  "深灰=沥青马路(带车道标线);中灰=人行道与空地(混凝土地面);紫色=发光地砖广场;",
  "砖红=建筑墙体(含建筑内部的隔墙);米色=建筑室内地板(去屋顶直接可见);白色=墙体上的开放豁口(出入口/房间之间的连通口——墙体在此完全中断,地面连续穿过,绝无门扇门框);橙色=实体障碍道具:街上是自动贩卖机/配电箱/垃圾箱/停靠的悬浮车,室内按建筑功能画成对应家具(吧台/货架/工作台/手术台/床铺/沙发/主机机柜)。",
  "【结构必须严格服从】每种颜色区域的位置、形状、大小与控制图完全一致:墙体(含内部隔墙)只出现在砖红处、室内地板只在米色处、每个白色豁口处必须可见连续地面穿过墙体;除控制图标注外不得添加任何新墙体/建筑/大型实体障碍;道路与人行道保持畅通。",
  "【内饰渲染·要丰富】每栋建筑赋予一个鲜明的赛博朋克功能身份(如义体诊所/拉面馆/夜店/黑客网吧/改装车间/当铺),室内的橙色块按该身份画成具体家具与设备,细节精致;米色地板本身也要画出地砖纹理、地毯、线缆、屏幕投影光斑等平贴细节,让房间看起来被人使用着——但所有额外装饰必须是纯平贴地面的(可被踩过),不得新增任何立体实体。",
  "【街景渲染·要丰富】人行道与马路画满平贴细节:车道标线、斑马线、井盖、涂鸦、水渍霓虹倒影、地面电缆、通风格栅、灯带;沿街可加贴墙的霓虹招牌光晕(投在地面的光斑);整体细节密集但规整清晰,环境叙事感强。",
  "【画风】不得把控制图的纯色色块当最终画风照搬——以高精细像素艺术重绘为赛博朋克都市夜景:霓虹青、品红、暗紫、警示黄;湿漉路面反光、蒸汽氤氲;像素颗粒统一、描边清晰。",
  "【硬约束】严格90度垂直俯视(正交投影,非等距);所有建筑去屋顶剖面;以一个玩家角色为比例基准(豁口宽约1.5个角色,主街宽约6个角色,家具1~2个角色占地);无人物、无文字、无UI、无水印;画面铺满。",
  "负向:等距视角,透视,屋顶,门扇,门板,人物,文字,水印,模糊,改变布局,新增建筑,空旷单调。",
].join(" ");

async function generateArt(controlPng) {
  const uri = `data:image/png;base64,${controlPng.toString("base64")}`;
  console.log("[structure-first] 提交出图(结构条件 img2img)…");
  const submit = curlJson("POST", `${BASE}/images/generations`, { model: "gpt-image-2", prompt: PROMPT, n: 1, size: "1:1", resolution: "2k", quality: "high", image_urls: [uri] });
  const taskId = submit?.data?.[0]?.task_id;
  if (!taskId) throw new Error("无 task_id: " + JSON.stringify(submit).slice(0, 160));
  console.log("[structure-first] task:", taskId);
  let url = null;
  for (let i = 0; i < 120; i++) {
    await sleep(5000);
    const q = curlJson("GET", `${BASE}/tasks/${taskId}`);
    const d = q?.data || {};
    if (d.status === "completed") { url = d?.result?.images?.[0]?.url?.[0]; break; }
    if (d.status === "failed") throw new Error("任务失败: " + JSON.stringify(d.error || d).slice(0, 160));
  }
  if (!url) throw new Error("轮询超时");
  const raw = join(OUT, "_art_raw.png");
  spawnSync("curl", ["-sS", "--retry", "3", "-m", "180", "-o", raw, url], { encoding: "utf8" });
  return readFileSync(raw);
}

// ============ ④ 碰撞叠加验证 ============
async function renderOverlay(g, artPng) {
  const cs = 1024 / N;
  const rects = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    if (!WALKABLE.has(g[y][x])) rects.push(`<rect x="${x * cs}" y="${y * cs}" width="${cs}" height="${cs}" fill="rgba(255,30,30,0.45)"/>`);
  }
  const svg = Buffer.from(`<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">${rects.join("")}</svg>`);
  return sharp(artPng).resize(1024, 1024).composite([{ input: svg }]).png().toBuffer();
}

// ============ 主流程 ============
const g = buildStructure();
const collision = g.map((row) => row.map((v) => (WALKABLE.has(v) ? 0 : 1)));
writeFileSync(join(OUT, "structure.json"), JSON.stringify({ gridWidth: N, gridHeight: N, semantic: g, grid: collision }));
const walk = collision.flat().filter((v) => v === 0).length;
console.log(`[structure-first] 结构生成:seed=${SEED},可走 ${((walk / (N * N)) * 100) | 0}%(碰撞真值,零 AI)`);

const control = await renderControl(g);
writeFileSync(join(OUT, "control.png"), control);
console.log("[structure-first] 语义控制图 -> control.png");

const art = await generateArt(control);
const art1024 = await sharp(art).resize(1024, 1024).png().toBuffer();
writeFileSync(join(OUT, "art.png"), art1024);
console.log("[structure-first] 出图完成 -> art.png");

writeFileSync(join(OUT, "_overlay.png"), await renderOverlay(g, art1024));
console.log("[structure-first] ✓ 碰撞叠加验证图 -> _overlay.png(红=结构真值的阻挡;看红块是否与画出的墙/道具重合)");
