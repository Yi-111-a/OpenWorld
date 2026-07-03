// 结构先行 + FrameRonin 双条件续画:在 structure-first-v3 下方接一块「运河码头」水场景。
//   结构:顶部 OV 行复制 v3 底部(碰撞跨块连续);马路同列南延→跨河桥→码头区;WATER 挡/BRIDGE 可走
//   条件:语义控制图 + v3 美术底带(不透明)贴顶部 → gpt-image-2 → 顶带逐字节硬恢复 → 拼接
//   node generators/worldgen/structure-first-water.mjs [northDir] [outDir] [seed]
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { spawnSync } from "child_process";
import { readFileSync, writeFileSync, mkdirSync } from "fs";
const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, "../../.env") });
const sharp = (await import("sharp")).default;

const NORTH = process.argv[2] || join(__dirname, "../../output/worldgen-runs/structure-first-v3");
const OUT = process.argv[3] || join(__dirname, "../../output/worldgen-runs/structure-first-water");
const SEED = Number(process.argv[4] || 11);
mkdirSync(OUT, { recursive: true });

const BASE = (process.env.APIMART_BASE_URL || "https://api.apimart.ai/v1").replace(/\/+$/, "");
const KEY = process.env.APIMART_API_KEY || "";
if (!KEY) { console.error("✗ 未设置 APIMART_API_KEY"); process.exit(1); }

// ============ 语义类(demo 7 类 + 水 2 类) ============
const N = 64, OV = 2; // OV=重叠行数——贴边式衔接(2 行≈3%,肉眼不可见;旧值 10 行会把北块底部整段复制进本图顶部)
const C = { GROUND: 0, ROAD: 1, PLAZA: 2, WALL: 3, FLOOR: 4, DOOR: 5, PROP: 6, WATER: 7, BRIDGE: 8, ZONE: 9 };
const WALKABLE = new Set([C.GROUND, C.ROAD, C.PLAZA, C.FLOOR, C.DOOR, C.BRIDGE]);
const PALETTE = {
  [C.GROUND]: [96, 100, 112], [C.ROAD]: [42, 44, 52], [C.PLAZA]: [138, 74, 168],
  [C.WALL]: [178, 52, 52], [C.FLOOR]: [214, 198, 160], [C.DOOR]: [255, 255, 255],
  [C.PROP]: [255, 136, 0],
  [C.WATER]: [24, 78, 132],   // 深蓝 运河水面(挡)
  [C.BRIDGE]: [146, 104, 58], // 木褐 桥面(可走)
  [C.ZONE]: [150, 56, 8],     // 深棕红 密集堆放区(整块挡,模型自由渲染密集小物件)
};

function mulberry32(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rnd = mulberry32(SEED);
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));

// ============ ① 南块结构 ============
const north = JSON.parse(readFileSync(join(NORTH, "structure.json"), "utf8"));
function buildStructure() {
  const g = Array.from({ length: N }, () => new Array(N).fill(C.GROUND));
  const fill = (x0, y0, x1, y1, v) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (x >= 0 && y >= 0 && x < N && y < N) g[y][x] = v; };
  const at = (x, y) => (x >= 0 && y >= 0 && x < N && y < N ? g[y][x] : -1);

  // 顶部 OV 行 = 北块底部 OV 行(结构逐格复制 → 跨块碰撞天然连续)
  for (let r = 0; r < OV; r++) for (let x = 0; x < N; x++) g[r][x] = north.semantic[N - OV + r][x];

  // 马路列:从复制带最后一行提取【连续路段】——每段各自南延成桥,段间空档保持水面
  // (修 v1 bug:min..max 填充把主路与小巷之间的空档也填成了 21 格宽巨桥,模型在桥侧画水导致"踩水")
  const runs = [];
  {
    let s = -1;
    for (let x = 0; x <= N; x++) {
      const isRoad = x < N && g[OV - 1][x] === C.ROAD;
      if (isRoad && s === -1) s = x;
      if (!isRoad && s !== -1) { runs.push([s, x - 1]); s = -1; }
    }
  }
  const mainRun = runs.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a), runs[0]);
  const rc0 = mainRun[0], rc1 = mainRun[1];

  // 运河(全宽水带)+ 两岸滨水步道
  const canalTop = 27, canalBot = 39;
  fill(0, canalTop, N - 1, canalBot, C.WATER);
  fill(0, canalTop - 2, N - 1, canalTop - 1, C.GROUND); // 北岸步道
  fill(0, canalBot + 1, N - 1, canalBot + 2, C.GROUND); // 南岸步道

  // 每条路段:南延到北岸 → 各自成桥(主路=大桥,小巷=窄桥) → 过河续到南缘
  for (const [a, b] of runs) {
    fill(a, OV, b, canalTop - 1, C.ROAD);
    fill(a, canalTop, b, canalBot, C.BRIDGE);
    fill(a, canalBot + 1, b, N - 1, C.ROAD);
  }
  // 南岸横向码头路(贯穿左右缘 → 东西扩图接口)
  fill(0, canalBot + 5, N - 1, canalBot + 8, C.ROAD);

  // —— 北岸(复制带与运河之间):左仓库 + 右小亭 ——
  function building(bx0, by0, bx1, by1, doorSides) {
    fill(bx0, by0, bx1, by1, C.WALL);
    fill(bx0 + 1, by0 + 1, bx1 - 1, by1 - 1, C.FLOOR);
    for (const side of doorSides) {
      if (side === "S") { const dx = ri(bx0 + 2, bx1 - 4); for (let i = 0; i < 3; i++) g[by1][dx + i] = C.DOOR; }
      if (side === "N") { const dx = ri(bx0 + 2, bx1 - 4); for (let i = 0; i < 3; i++) g[by0][dx + i] = C.DOOR; }
      if (side === "E") { const dy = ri(by0 + 2, by1 - 3); g[dy][bx1] = C.DOOR; g[dy + 1][bx1] = C.DOOR; }
      if (side === "W") { const dy = ri(by0 + 2, by1 - 3); g[dy][bx0] = C.DOOR; g[dy + 1][bx0] = C.DOOR; }
    }
    // 内饰:沿墙家具带 + 中央簇
    for (let x = bx0 + 1; x <= bx1 - 1; x++) {
      if (rnd() < 0.5 && at(x, by0 + 1) === C.FLOOR && at(x, by0) === C.WALL) g[by0 + 1][x] = C.PROP;
    }
    const cw = ri(2, 3), ch = ri(1, 2);
    const px = ri(bx0 + 2, Math.max(bx0 + 2, bx1 - 1 - cw)), py = ri(by0 + 3, Math.max(by0 + 3, by1 - 2 - ch));
    let clear = true;
    for (let y = py; y <= py + ch - 1; y++) for (let x = px; x <= px + cw - 1; x++) if (at(x, y) !== C.FLOOR) clear = false;
    if (clear) fill(px, py, px + cw - 1, py + ch - 1, C.PROP);
  }
  if (rc0 - 4 >= 14) building(3, OV + 2, rc0 - 4, canalTop - 4, ["S", "E"]); // 左:临河仓库
  if (N - 4 - (rc1 + 4) >= 10) building(rc1 + 4, OV + 2, N - 4, canalTop - 4, ["S", "W"]); // 右:船务所

  // —— 水面要素:栈桥伸进水里 + 泊船(PROP 挡) ——
  const pierX = ri(rc1 + 8, N - 10);
  fill(pierX, canalBot - 5, pierX + 1, canalBot, C.GROUND);            // 南岸栈桥伸入水中
  fill(pierX + 3, canalBot - 4, pierX + 6, canalBot - 2, C.PROP);       // 泊船(挡)
  const pier2X = ri(4, rc0 - 8);
  fill(pier2X, canalTop, pier2X + 1, canalTop + 4, C.GROUND);           // 北岸栈桥
  fill(pier2X - 4, canalTop + 1, pier2X - 1, canalTop + 3, C.PROP);     // 泊船

  // —— 南岸码头区:仓库 + 集装箱堆 + 起重机 ——
  building(4, canalBot + 11, 26, N - 4, ["N", "E"]);                    // 码头仓库
  // 大块堆放区(用户模式:整块碰撞区域,让模型渲染成挤满的集装箱阵——缝隙再小也无妨,反正整块不可走)
  fill(33, canalBot + 12, N - 5, N - 6, C.ZONE);                        // 东南集装箱堆场(大)
  fill(28, canalBot + 3, 33, canalBot + 4, C.ZONE);                     // 南岸小型托盘堆
  fill(N - 8, canalBot + 3, N - 6, canalBot + 4, C.PROP);               // 岸边起重机基座

  // —— 户外填充(修"建筑外太空"):摊位/贩卖机排/缆桩/外摆/地坪/杂物,带碰撞、不堵路 ——
  // 通用安全放置:只放 GROUND,周围 3×3 内无 DOOR,且放置后不会把路面掐死(8 邻至少 4 格仍可走)
  function safePlace(x, y) {
    if (at(x, y) !== C.GROUND) return false;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (at(x + dx, y + dy) === C.DOOR) return false;
    let free = 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      if (WALKABLE.has(at(x + dx, y + dy))) free++;
    }
    return free >= 4;
  }
  // ① 街边外摆摊位簇(L 形柜台):4~6 处
  let stalls = 0, sg = 0;
  while (stalls < ri(4, 6) && sg++ < 300) {
    const x = ri(3, N - 6), y = ri(OV + 1, N - 5);
    if (!safePlace(x, y) || !safePlace(x + 1, y) || !safePlace(x + 2, y) || !safePlace(x, y + 1)) continue;
    g[y][x] = C.PROP; g[y][x + 1] = C.PROP; g[y][x + 2] = C.PROP; g[y + 1][x] = C.PROP; // L 形
    stalls++;
  }
  // ② 贴墙成排贩卖机/电箱:5~8 排
  let rows2 = 0; sg = 0;
  while (rows2 < ri(5, 8) && sg++ < 400) {
    const x = ri(2, N - 6), y = ri(OV + 1, N - 4);
    const nearWall = at(x, y - 1) === C.WALL || at(x, y + 1) === C.WALL || at(x - 1, y) === C.WALL || at(x + 1, y) === C.WALL;
    if (!nearWall) continue;
    const horiz = at(x, y - 1) === C.WALL || at(x, y + 1) === C.WALL;
    const len = ri(2, 4);
    let ok = true;
    for (let i = 0; i < len; i++) if (!safePlace(horiz ? x + i : x, horiz ? y : y + i)) ok = false;
    if (!ok) continue;
    for (let i = 0; i < len; i++) g[horiz ? y : y + i][horiz ? x + i : x] = C.PROP;
    rows2++;
  }
  // ③ 滨水缆桩阵:两岸步道边缘每隔 5~7 格一个(单格,凭它小不会堵路)
  for (let x = 2; x < N - 2; x += ri(5, 7)) {
    if (at(x, canalTop - 2) === C.GROUND && at(x, canalTop - 1) === C.GROUND) g[canalTop - 2][x] = C.PROP;
    if (at(x + 2, canalBot + 2) === C.GROUND && at(x + 2, canalBot + 1) === C.GROUND) g[canalBot + 2][x + 2] = C.PROP;
  }
  // ④ 码头散件:货箱对/油桶/叉车(1×2、2×2),8~12 件
  let bits = 0; sg = 0;
  while (bits < ri(8, 12) && sg++ < 400) {
    const x = ri(2, N - 4), y = ri(canalBot + 3, N - 3);
    const w = ri(1, 2), h = ri(1, 2);
    let ok = true;
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (!safePlace(xx, yy)) ok = false;
    if (!ok) continue;
    fill(x, y, x + w - 1, y + h - 1, C.PROP);
    bits++;
  }
  // ⑤ 北岸杂物:垃圾堆/设备箱散点 4~6 件
  bits = 0; sg = 0;
  while (bits < ri(4, 6) && sg++ < 200) {
    const x = ri(2, N - 3), y = ri(OV + 1, canalTop - 3);
    if (!safePlace(x, y)) continue;
    g[y][x] = C.PROP;
    bits++;
  }
  // ⑥ 小块发光地坪(PLAZA 4×4):两岸各一块空旷处(纯视觉,可走)
  for (const [zx, zy] of [[ri(4, N - 8), ri(OV + 2, canalTop - 7)], [ri(4, N - 8), ri(canalBot + 10, N - 8)]]) {
    let clear = true;
    for (let y = zy; y < zy + 4; y++) for (let x = zx; x < zx + 4; x++) if (at(x, y) !== C.GROUND) clear = false;
    if (clear) fill(zx, zy, zx + 3, zy + 3, C.PLAZA);
  }

  // —— 连通保险:从主路 flood,未连通的隔墙格开 DOOR(不碰水) ——
  const seen = Array.from({ length: N }, () => new Array(N).fill(false));
  const q = [[rc0 + 2, canalBot + 6]]; seen[canalBot + 6][rc0 + 2] = true;
  while (q.length) {
    const [x, y] = q.pop();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= N || ny >= N || seen[ny][nx] || !WALKABLE.has(g[ny][nx])) continue;
      seen[ny][nx] = true; q.push([nx, ny]);
    }
  }
  for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
    if (!WALKABLE.has(g[y][x]) || seen[y][x]) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (at(x + dx, y + dy) === C.WALL && seen[y + dy * 2]?.[x + dx * 2]) {
        g[y + dy][x + dx] = C.DOOR;
        const q2 = [[x, y]]; seen[y][x] = true;
        while (q2.length) {
          const [x2, y2] = q2.pop();
          for (const [dx2, dy2] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x2 + dx2, ny = y2 + dy2;
            if (nx < 0 || ny < 0 || nx >= N || ny >= N || seen[ny][nx] || !WALKABLE.has(g[ny][nx])) continue;
            seen[ny][nx] = true; q2.push([nx, ny]);
          }
        }
        break;
      }
    }
  }
  return g;
}

// ============ ② 条件图 = 语义控制图 + 北块美术底带(不透明贴顶) ============
async function renderCondition(g) {
  const raw = Buffer.alloc(N * N * 3);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const [r, gg, b] = PALETTE[g[y][x]];
    const i = (y * N + x) * 3;
    raw[i] = r; raw[i + 1] = gg; raw[i + 2] = b;
  }
  const control = await sharp(raw, { raw: { width: N, height: N, channels: 3 } }).resize(1024, 1024, { kernel: "nearest" }).png().toBuffer();
  // 北块美术底带(1024 × bandPx)贴到条件图顶部(grid-global-seamless-skin 手法:不透明合成,透明会被当留白)
  const bandPx = Math.round((OV / N) * 1024);
  const northArt = await sharp(readFileSync(join(NORTH, "art.png"))).resize(1024, 1024).png().toBuffer();
  const band = await sharp(northArt).extract({ left: 0, top: 1024 - bandPx, width: 1024, height: bandPx }).png().toBuffer();
  const condition = await sharp(control).composite([{ input: band, left: 0, top: 0 }]).png().toBuffer();
  return { control, condition, band, bandPx, northArt };
}

// ============ ③ 出图 ============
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
  "参考图是一张「混合条件图」:最顶部有一条很窄的真实地图边条(约3%,相邻地块的底缘,赛博朋克像素夜景),其余区域是纯色语义结构控制图。",
  "【顶部边条·最高优先级】它不是色块示意——必须视为最终定稿,原样保留、不要重画;本图内容从这条边条向下无缝延续:边条里的马路、人行道在其正下方以完全相同的位置和宽度继续,地面材质、颜色、亮度与边条完全一致,衔接处绝对不允许出现明暗分界线、横向阴影带或材质突变。",
  "【语义色块含义(结构权威)】深灰=沥青马路(带车道标线);中灰=人行道/空地/滨水步道/伸入水中的栈桥(混凝土地面);砖红=建筑墙体;米色=建筑室内地板(去屋顶直接可见);白色=墙体上的开放豁口(无门扇,地面连续穿过);橙色=实体障碍:街上是集装箱/起重机/设备箱,水里是泊靠的驳船,室内按建筑功能画家具(货架/工作台/吧台);",
  "深蓝=运河水面(不可通行——画深色水体、霓虹倒影、涟漪、漂浮杂物,水面绝不画可行走的东西);木褐=跨水桥面(可通行——像素木板或金属栈桥,与两岸道路齐平无缝相接,两侧有矮栏杆,栏杆不占路面);",
  "深棕红=密集堆放区(整块不可通行——把该区域画成挤得满满的集装箱阵/货箱堆/托盘垛,许多小物件紧挨排列,物件间缝隙很小无妨,但堆放物必须基本铺满整个色块区域,不要留大片空地面)。",
  "【结构必须严格服从】每种颜色区域的位置、形状、大小与条件图完全一致;水域边界严格按深蓝范围画;除标注外不得添加任何新墙体/建筑/大型障碍;桥面与道路必须连成一条不断的通路。",
  "【场景身份】这是赛博朋克运河码头区:北岸船务所与临河仓库,南岸集装箱码头;室内内饰丰富(按功能配家具);街面的橙色道具按位置画成:外摆小吃摊柜台、成排自动贩卖机、配电箱、滨水缆桩、货箱堆、油桶、叉车、垃圾堆——种类多样、细节精致;地面另加平贴细节(缆绳、吊装标线、水渍、油污、霓虹光斑、井盖),让街面饱满有生活感,但一切额外装饰必须纯平贴、不得新增立体实体。",
  "【画风】延续顶部真实带的赛博朋克像素夜景画风:霓虹青、品红、暗紫、警示黄,湿漉反光;像素颗粒与顶带一致。",
  "【硬约束】严格90度垂直俯视;建筑去屋顶剖面;比例基准=一个玩家角色(豁口1.5角色宽,主街6角色宽);无人物、无文字、无UI、无水印;画面铺满。",
  "负向:等距视角,透视,屋顶,门扇,人物,文字,水印,模糊,改变布局,新增建筑,水上行走面,顶带重画。",
].join(" ");

async function generateArt(condition) {
  const uri = `data:image/png;base64,${condition.toString("base64")}`;
  console.log("[structure-water] 提交出图(结构+邻带双条件)…");
  const submit = curlJson("POST", `${BASE}/images/generations`, { model: "gpt-image-2", prompt: PROMPT, n: 1, size: "1:1", resolution: "2k", quality: "high", image_urls: [uri] });
  const taskId = submit?.data?.[0]?.task_id;
  if (!taskId) throw new Error("无 task_id: " + JSON.stringify(submit).slice(0, 160));
  console.log("[structure-water] task:", taskId);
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

// ============ 主流程 ============
const g = buildStructure();
const collision = g.map((row) => row.map((v) => (WALKABLE.has(v) ? 0 : 1)));
writeFileSync(join(OUT, "structure.json"), JSON.stringify({ gridWidth: N, gridHeight: N, semantic: g, grid: collision }));
const walk = collision.flat().filter((v) => v === 0).length;
console.log(`[structure-water] 南块结构:seed=${SEED},可走 ${((walk / (N * N)) * 100) | 0}%,顶部 ${OV} 行复制北块(碰撞跨块连续)`);

const { control, condition, band, bandPx, northArt } = await renderCondition(g);
writeFileSync(join(OUT, "control.png"), control);
writeFileSync(join(OUT, "condition.png"), condition);
console.log("[structure-water] 条件图(控制图+北块底带) -> condition.png");

let art = await generateArt(condition);
art = await sharp(art).resize(1024, 1024).png().toBuffer();
// FrameRonin 铁律:顶带硬恢复;但带的【下缘 24px 做透明渐变羽化】——
// 跨块边界(带顶部)仍逐字节精确,带与本块新画内容的衔接处平滑过渡,消除"明暗分界线"。
const F = 16;
{
  const { data, info } = await sharp(band).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let y = Math.max(0, info.height - F); y < info.height; y++) {
    const a = Math.round(255 * (info.height - y) / F);
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * 4 + 3;
      data[i] = Math.min(data[i], a);
    }
  }
  const feathered = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
  art = await sharp(art).composite([{ input: feathered, left: 0, top: 0 }]).png().toBuffer();
}
writeFileSync(join(OUT, "art.png"), art);
console.log("[structure-water] 出图+顶带硬恢复(下缘 24px 羽化) -> art.png");

// 碰撞叠加
const cs = 1024 / N, rects = [];
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  if (!WALKABLE.has(g[y][x])) rects.push(`<rect x="${x * cs}" y="${y * cs}" width="${cs}" height="${cs}" fill="rgba(255,30,30,0.45)"/>`);
}
const svg = Buffer.from(`<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">${rects.join("")}</svg>`);
writeFileSync(join(OUT, "_overlay.png"), await sharp(art).composite([{ input: svg }]).png().toBuffer());

// 上下拼接(南块顶带与北块底带重叠 → 南块贴在 y = 1024 - bandPx 处)
const H = 1024 + 1024 - bandPx;
await sharp({ create: { width: 1024, height: H, channels: 4, background: "#101018" } })
  .composite([{ input: northArt, left: 0, top: 0 }, { input: art, left: 0, top: 1024 - bandPx }])
  .png().toFile(join(OUT, "_combined.png"));
console.log(`[structure-water] ✓ 拼接图 -> _combined.png (1024×${H})`);
