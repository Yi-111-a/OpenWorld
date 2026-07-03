// 结构先行 · 完整管线(正式版):主题化结构生成 + 边缘续接扩图 + 双条件出图 + 贴边 portal。
// 汇集全部已验证模式:碰撞真值/ZONE 堆放区/路段分桥/safePlace 户外填充/贴边式衔接(OV=2)/
// 角块双边条硬恢复+羽化/连通保险。
//
// 用法:
//   node generators/worldgen/structure-pipeline.mjs expand  <runDir> <cell_R_C> <theme> [seed]
//   node generators/worldgen/structure-pipeline.mjs portals <runDir> <worldId>
//   node generators/worldgen/structure-pipeline.mjs auto    <runDir> <worldId> <cell_R_C> [seed]
//     auto = LLM 决定主题+区名+场景描述(无 key/WORLDGEN_FAKE=1 时确定性兜底)→ expand
//            → 更新 world-design/layout → runBuild → portals,一条命令扩图。
//     注意:auto 会重建 output/worlds/<worldId>(先停服务端);扩出矩形网格外未生成的格会以占位兜底。
// runDir 约定:struct/cell_R_C.json(语义+碰撞) tiles/cell_R_C.png walk/cell_R_C/05-walkable-grid.json
// 主题:market(夜市街区) shipyard(船坞区) —— 注册制,后续随管线扩充。
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { spawnSync } from "child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs";
const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, "../../.env") });
const sharp = (await import("sharp")).default;

// ============ 共享:语义类/调色板/可走集 ============
export const N = 64, OV = 2; // 贴边式衔接:2 行/列结构复制(32px,不可见)
export const C = { GROUND: 0, ROAD: 1, PLAZA: 2, WALL: 3, FLOOR: 4, DOOR: 5, PROP: 6, WATER: 7, BRIDGE: 8, ZONE: 9 };
export const WALKABLE = new Set([C.GROUND, C.ROAD, C.PLAZA, C.FLOOR, C.DOOR, C.BRIDGE]);
export const PALETTE = {
  [C.GROUND]: [96, 100, 112], [C.ROAD]: [42, 44, 52], [C.PLAZA]: [138, 74, 168],
  [C.WALL]: [178, 52, 52], [C.FLOOR]: [214, 198, 160], [C.DOOR]: [255, 255, 255],
  [C.PROP]: [255, 136, 0], [C.WATER]: [24, 78, 132], [C.BRIDGE]: [146, 104, 58], [C.ZONE]: [150, 56, 8],
};

function mulberry32(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ============ 共享:结构工具箱(主题函数拿到的 ctx) ============
function makeToolkit(g, seed) {
  const rnd = mulberry32(seed);
  const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const at = (x, y) => (x >= 0 && y >= 0 && x < N && y < N ? g[y][x] : -1);
  const fill = (x0, y0, x1, y1, v) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (x >= 0 && y >= 0 && x < N && y < N) g[y][x] = v; };
  const safePlace = (x, y) => {
    if (at(x, y) !== C.GROUND) return false;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (at(x + dx, y + dy) === C.DOOR) return false;
    let free = 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) if (WALKABLE.has(at(x + dx, y + dy))) free++;
    return free >= 4;
  };
  // 建筑:外墙+地板+门+沿墙家具带+中央家具簇;可选内部隔墙
  function building(bx0, by0, bx1, by1, doorSides, opts = {}) {
    fill(bx0, by0, bx1, by1, C.WALL);
    fill(bx0 + 1, by0 + 1, bx1 - 1, by1 - 1, C.FLOOR);
    if (opts.splitX && bx1 - bx0 > 12) {
      const sx = opts.splitX;
      for (let y = by0; y <= by1; y++) if (at(sx, y) === C.FLOOR) g[y][sx] = C.WALL;
      const dy = ri(by0 + 2, by1 - 3);
      if (at(sx, dy) === C.WALL) g[dy][sx] = C.DOOR;
      if (at(sx, dy + 1) === C.WALL) g[dy + 1][sx] = C.DOOR;
    }
    for (const side of doorSides) {
      if (side === "S" || side === "N") {
        const y = side === "N" ? by0 : by1;
        const dx = ri(bx0 + 2, Math.max(bx0 + 2, bx1 - 4));
        for (let i = 0; i < 3; i++) if (at(dx + i, y) === C.WALL) g[y][dx + i] = C.DOOR;
      } else {
        const x = side === "W" ? bx0 : bx1;
        const dy = ri(by0 + 2, Math.max(by0 + 2, by1 - 3));
        for (let i = 0; i < 2; i++) if (at(x, dy + i) === C.WALL) g[dy + i][x] = C.DOOR;
      }
    }
    // 内饰:沿墙带(不堵门)+中央簇
    const rooms = opts.splitX ? [[bx0 + 1, by0 + 1, opts.splitX - 1, by1 - 1], [opts.splitX + 1, by0 + 1, bx1 - 1, by1 - 1]] : [[bx0 + 1, by0 + 1, bx1 - 1, by1 - 1]];
    for (const [rx0, ry0, rx1, ry1] of rooms) {
      if (rx1 - rx0 < 3 || ry1 - ry0 < 3) continue;
      for (const [ex0, ey0, ex1, ey1, hx, hy] of [
        [rx0, ry0, rx1, ry0, 1, 0], [rx0, ry1, rx1, ry1, 1, 0], [rx0, ry0, rx0, ry1, 0, 1], [rx1, ry0, rx1, ry1, 0, 1],
      ]) {
        if (rnd() < 0.35) continue;
        let x = ex0, y = ey0, seg = 0;
        while (x <= ex1 && y <= ey1) {
          let nearDoor = false;
          for (let dy = -1; dy <= 1 && !nearDoor; dy++) for (let dx = -1; dx <= 1; dx++) if (at(x + dx, y + dy) === C.DOOR) nearDoor = true;
          if (!nearDoor && at(x, y) === C.FLOOR) { if (seg < ri(2, 5)) { g[y][x] = C.PROP; seg++; } else seg = -2; }
          x += hx; y += hy;
        }
      }
      const clusters = Math.max(1, Math.min(3, (((rx1 - rx0) * (ry1 - ry0)) / 30) | 0));
      for (let i = 0; i < clusters; i++) {
        const w = ri(2, 3), h = ri(1, 2);
        const px = ri(rx0 + 1, Math.max(rx0 + 1, rx1 - w)), py = ri(ry0 + 2, Math.max(ry0 + 2, ry1 - h));
        let clear = true;
        for (let y = py; y < py + h; y++) for (let x = px; x < px + w; x++) if (at(x, y) !== C.FLOOR) clear = false;
        if (clear) fill(px, py, px + w - 1, py + h - 1, C.PROP);
      }
    }
  }
  // 户外散件填充(种类由渲染层按位置决定)
  function scatterProps(count, x0, y0, x1, y1) {
    let placed = 0, guard = 0;
    while (placed < count && guard++ < 400) {
      const x = ri(x0, x1), y = ri(y0, y1);
      const w = ri(1, 2), h = ri(1, 2);
      let ok = true;
      for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (!safePlace(xx, yy)) ok = false;
      if (!ok) continue;
      fill(x, y, x + w - 1, y + h - 1, C.PROP);
      placed++;
    }
  }
  return { rnd, ri, at, fill, safePlace, building, scatterProps };
}

// ============ 共享:边缘续接(从复制边提取连续段) ============
// west 边(cols 0..OV-1 已复制):在 col=OV-1 上提取水平方向的 ROAD/WATER 行段
function edgeRuns(g, kind, axis) {
  // axis "west" → 扫 col OV-1 的行;axis "north" → 扫 row OV-1 的列
  const runs = [];
  let s = -1;
  for (let t = 0; t <= N; t++) {
    const v = t < N ? (axis === "west" ? g[t][OV - 1] : g[OV - 1][t]) : -999;
    const hit = v === kind;
    if (hit && s === -1) s = t;
    if (!hit && s !== -1) { runs.push([s, t - 1]); s = -1; }
  }
  return runs;
}

// ============ 共享:连通保险(flood + 隔墙开门) ============
function ensureConnectivity(g, seedPt) {
  const seen = Array.from({ length: N }, () => new Array(N).fill(false));
  const flood = (sx, sy) => {
    const q = [[sx, sy]];
    if (!WALKABLE.has(g[sy][sx]) || seen[sy][sx]) return;
    seen[sy][sx] = true;
    while (q.length) {
      const [x, y] = q.pop();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= N || ny >= N || seen[ny][nx] || !WALKABLE.has(g[ny][nx])) continue;
        seen[ny][nx] = true; q.push([nx, ny]);
      }
    }
  };
  flood(seedPt[0], seedPt[1]);
  let carved = 0;
  for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
    if (!WALKABLE.has(g[y][x]) || seen[y][x]) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (g[y + dy]?.[x + dx] === C.WALL && seen[y + dy * 2]?.[x + dx * 2]) {
        g[y + dy][x + dx] = C.DOOR; carved++;
        flood(x, y);
        break;
      }
    }
  }
  return carved;
}

// ============ 主题注册表 ============
// 每个主题:build(g, tk, edges) 就地修改 g;返回 { desc } 供提示词用。
// edges = { westRoads, westWater, northRoads }(各为 [start,end][],不存在的邻居为空数组)
const THEMES = {
  // 夜市街区(东城):西侧道路续入,新增南向纵街;发光夜市广场+摊位堆 ZONE+两栋食肆当铺
  market(g, tk, edges) {
    const { ri, at, fill, building, scatterProps } = tk;
    // 西侧道路全部向东延续(贯穿出东缘 → 未来继续扩图)
    for (const [a, b] of edges.westRoads) fill(OV, a, N - 1, b, C.ROAD);
    // 南向纵街(cols 44-49):贯穿到南缘 → 给下方角块接口
    fill(44, OV, 49, N - 1, C.ROAD);
    // 中央夜市广场(主路南侧)
    fill(18, 38, 33, 47, C.PLAZA);
    // 摊位堆 ZONE(夜市摊群,整块挡、渲染成挤满的小吃摊)
    fill(8, 40, 14, 45, C.ZONE);
    fill(36, 38, 41, 43, C.ZONE);
    fill(20, 50, 30, 54, C.ZONE);
    // 北楼:面馆大厅(alley 之上),带隔墙
    building(4, OV + 1, 30, 11, ["S", "E"], { splitX: 18 });
    // 中楼:当铺(alley 与主路之间)
    building(6, 19, 24, 27, ["N", "S"]);
    // 东楼:茶室(纵街东侧)
    building(52, 20, 61, 34, ["W", "S"]);
    // 东南小亭
    building(53, 44, 60, 51, ["W"]);
    // 户外散件
    scatterProps(ri(8, 12), 2, OV + 1, N - 3, N - 3);
    return { desc: "赛博朋克夜市街区:霓虹夜市大广场(紫色发光地坪),摊位堆区画成挤满的小吃摊/货摊阵(缝隙小无妨,铺满色块),北侧面馆大厅(长桌圆凳后厨),中部当铺(柜台货架),东侧茶室与小亭;街面外摆、贩卖机、灯柱丰富。" };
  },
  // 船坞区(东码头):西侧运河+码头路续入,北侧纵街续入并跨河成桥;船坞大厅+干船坞 ZONE+管材堆场
  shipyard(g, tk, edges) {
    const { ri, at, fill, building, scatterProps } = tk;
    // 运河(全宽向东延续)+ 两岸步道
    for (const [a, b] of edges.westWater) {
      fill(OV, a, N - 1, b, C.WATER);
      fill(OV, a - 2, N - 1, a - 1, C.GROUND);
      fill(OV, b + 1, N - 1, b + 2, C.GROUND);
    }
    const wTop = edges.westWater.length ? edges.westWater[0][0] : 27;
    const wBot = edges.westWater.length ? edges.westWater[0][1] : 39;
    // 西侧码头路向东延续(贯穿出东缘)
    for (const [a, b] of edges.westRoads) fill(OV, a, N - 1, b, C.ROAD);
    // 北侧纵街续入 → 跨河桥 → 接码头路
    for (const [a, b] of edges.northRoads) {
      fill(a, OV, b, wTop - 1, C.ROAD);
      fill(a, wTop, b, wBot, C.BRIDGE);
      fill(a, wBot + 1, b, N - 1, C.ROAD);
    }
    // 北岸:船坞大厅(大,带隔墙)+ 管材堆场 ZONE
    const roadL = edges.northRoads.length ? edges.northRoads[0][0] : 44;
    building(4, OV + 2, Math.min(38, roadL - 4), wTop - 5, ["S", "E"], { splitX: 22 });
    fill(Math.min(52, N - 10), OV + 2, N - 4, wTop - 8, C.ZONE);
    // 运河泊船(挡)
    fill(8, wTop + 3, 14, wTop + 6, C.PROP);
    fill(54, wBot - 5, 60, wBot - 2, C.PROP);
    // 南岸:干船坞 ZONE(渲染成维修中的驳船)+ 集装箱堆 ZONE + 岸边起重机
    fill(5, wBot + 10, 27, N - 3, C.ZONE);
    fill(33, wBot + 10, 42, N - 3, C.ZONE);
    fill(30, wBot + 3, 32, wBot + 4, C.PROP);
    // 东南小屋(值班室)
    building(50, wBot + 10, 60, N - 4, ["N", "W"]);
    // 滨水缆桩
    for (let x = 4; x < N - 2; x += ri(5, 7)) {
      if (at(x, wTop - 2) === C.GROUND) g[wTop - 2][x] = C.PROP;
      if (at(x + 2, wBot + 2) === C.GROUND) g[wBot + 2][x + 2] = C.PROP;
    }
    scatterProps(ri(8, 12), 2, OV + 1, N - 3, N - 3);
    return { desc: "赛博朋克船坞区:运河自西延续,纵街跨河大桥;北岸船坞大厅(机库式内部:龙门吊/工作台/零件架),管材堆场画成密集管材/钢梁垛;南岸干船坞区画成一艘维修中的驳船与脚手架挤满色块,集装箱堆场,值班室,岸边起重机与缆桩。" };
  },
};

// ============ 出图 ============
const BASE = (process.env.APIMART_BASE_URL || "https://api.apimart.ai/v1").replace(/\/+$/, "");
const KEY = process.env.APIMART_API_KEY || "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sleepSync = (ms) => spawnSync(process.execPath, ["-e", `setTimeout(()=>{}, ${ms})`]);
function curlJson(method, url, body, outDir) {
  const args = ["-sS", "--retry", "2", "-m", "300", "-X", method, url, "-H", `Authorization: Bearer ${KEY}`, "-H", "Content-Type: application/json"];
  if (body) { const tmp = join(outDir, "_payload.json"); writeFileSync(tmp, JSON.stringify(body)); args.push("--data", `@${tmp}`); }
  for (let a = 1; a <= 4; a++) {
    const r = spawnSync("curl", args, { encoding: "utf8", maxBuffer: 1 << 28 });
    if (r.status === 0) { try { return JSON.parse(r.stdout); } catch {} }
    if (a < 4) sleepSync(3000);
  }
  throw new Error("curl 失败");
}
async function callImage(prompt, conditionBuf, outDir, tag) {
  const uri = `data:image/png;base64,${conditionBuf.toString("base64")}`;
  const submit = curlJson("POST", `${BASE}/images/generations`, { model: "gpt-image-2", prompt, n: 1, size: "1:1", resolution: "2k", quality: "high", image_urls: [uri] }, outDir);
  const taskId = submit?.data?.[0]?.task_id;
  if (!taskId) throw new Error("无 task_id: " + JSON.stringify(submit).slice(0, 160));
  console.log(`[pipeline] ${tag} task=${taskId}`);
  let url = null;
  for (let i = 0; i < 120; i++) {
    await sleep(5000);
    const q = curlJson("GET", `${BASE}/tasks/${taskId}`, null, outDir);
    const d = q?.data || {};
    if (d.status === "completed") { url = d?.result?.images?.[0]?.url?.[0]; break; }
    if (d.status === "failed") throw new Error("任务失败: " + JSON.stringify(d.error || d).slice(0, 160));
  }
  if (!url) throw new Error("轮询超时");
  const raw = join(outDir, `_${tag}_raw.png`);
  spawnSync("curl", ["-sS", "--retry", "3", "-m", "180", "-o", raw, url], { encoding: "utf8" });
  return readFileSync(raw);
}

const PROMPT_LEGEND = [
  "【语义色块含义(结构权威)】深灰=沥青马路(带车道标线);中灰=人行道/空地/滨水步道(混凝土地面);紫色=发光地砖广场;",
  "砖红=建筑墙体(含内部隔墙);米色=建筑室内地板(去屋顶直接可见);白色=墙体上的开放豁口(无门扇,地面连续穿过);",
  "橙色=实体障碍道具(按场景画成摊位/贩卖机/设备箱/缆桩/货箱/泊船/家具);深蓝=水面(不可通行,画深色水体霓虹倒影,水上绝不画可走面);",
  "木褐=跨水桥面(可通行,木板/金属栈桥与两岸道路齐平相接);深棕红=密集堆放区(整块不可通行,画成挤得满满的小物件阵,铺满色块不留大空地)。",
].join("");
const PROMPT_RULES = [
  "【结构必须严格服从】每种颜色区域的位置、形状、大小与条件图完全一致;除标注外不得添加任何新墙体/建筑/大型实体障碍;道路桥面连成不断通路。",
  "【丰富渲染】每栋建筑赋予鲜明功能身份,室内橙色块画成对应家具设备,细节精致;地面加平贴细节(地砖纹理/涂鸦/电缆/水渍/霓虹光斑/井盖),饱满有生活感,但一切额外装饰必须纯平贴、不得新增立体实体。",
  "【画风】高精细像素艺术,赛博朋克都市夜景:霓虹青、品红、暗紫、警示黄;湿漉路面反光;像素颗粒统一、描边清晰。",
  "【硬约束】严格90度垂直俯视(正交投影);建筑去屋顶剖面;比例基准=一个玩家角色(豁口1.5角色宽,主街6角色宽,家具1~2角色占地);无人物、无文字、无UI、无水印;画面铺满。",
  "负向:等距视角,透视,屋顶,门扇,人物,文字,水印,模糊,改变布局,新增建筑,水上行走面。",
].join("");

// ============ expand:生成一块新图 ============
// flavor:可选的「场景身份」覆写(auto 模式由 LLM 生成,渲染氛围随之变化;结构仍由 theme 函数决定)
export async function expandTile({ runDir, cell, theme, seed = 42, flavor = "" }) {
  const m = /^cell_(\d+)_(\d+)$/.exec(cell);
  if (!m) throw new Error("cell 格式应为 cell_R_C");
  const [row, col] = [Number(m[1]), Number(m[2])];
  const themeFn = THEMES[theme];
  if (!themeFn) throw new Error(`未知主题 ${theme}(可用:${Object.keys(THEMES).join("/")})`);
  const outDir = join(runDir, "gen", cell);
  mkdirSync(outDir, { recursive: true });
  mkdirSync(join(runDir, "tiles"), { recursive: true });
  mkdirSync(join(runDir, "walk", cell), { recursive: true });
  mkdirSync(join(runDir, "struct"), { recursive: true });

  // 邻居(已存在才算)
  const westKey = `cell_${row}_${col - 1}`, northKey = `cell_${row - 1}_${col}`;
  const west = existsSync(join(runDir, "struct", `${westKey}.json`))
    ? { sem: JSON.parse(readFileSync(join(runDir, "struct", `${westKey}.json`), "utf8")).semantic, art: join(runDir, "tiles", `${westKey}.png`) }
    : null;
  const north = existsSync(join(runDir, "struct", `${northKey}.json`))
    ? { sem: JSON.parse(readFileSync(join(runDir, "struct", `${northKey}.json`), "utf8")).semantic, art: join(runDir, "tiles", `${northKey}.png`) }
    : null;
  if (!west && !north) throw new Error("新块必须至少有一个已存在的西/北邻居");

  // ① 结构:GROUND 打底 → 复制邻边(西列先、北行后;角落 2×2 两来源逐字节一致,顺序无关)
  const g = Array.from({ length: N }, () => new Array(N).fill(C.GROUND));
  if (west) for (let r = 0; r < N; r++) for (let c = 0; c < OV; c++) g[r][c] = west.sem[r][N - OV + c];
  if (north) for (let r = 0; r < OV; r++) for (let c = 0; c < N; c++) g[r][c] = north.sem[N - OV + r][c];

  const tk = makeToolkit(g, seed);
  const edges = {
    westRoads: west ? edgeRuns(g, C.ROAD, "west") : [],
    westWater: west ? edgeRuns(g, C.WATER, "west") : [],
    northRoads: north ? edgeRuns(g, C.ROAD, "north") : [],
  };
  const { desc } = themeFn(g, tk, edges);
  // 连通保险(种子点取第一条路)
  const seedPt = edges.westRoads.length ? [OV + 2, edges.westRoads[0][0]] : edges.northRoads.length ? [edges.northRoads[0][0], OV + 2] : [N >> 1, N >> 1];
  const carved = ensureConnectivity(g, seedPt);

  const collision = g.map((r) => r.map((v) => (WALKABLE.has(v) ? 0 : 1)));
  writeFileSync(join(runDir, "struct", `${cell}.json`), JSON.stringify({ gridWidth: N, gridHeight: N, semantic: g, grid: collision }));
  writeFileSync(join(runDir, "walk", cell, "05-walkable-grid.json"), JSON.stringify({ gridWidth: N, gridHeight: N, grid: collision }));
  const walk = collision.flat().filter((v) => v === 0).length;
  console.log(`[pipeline] ${cell} 结构:主题=${theme} 可走 ${((walk / (N * N)) * 100) | 0}% 凿通${carved} 邻=${[west && "西", north && "北"].filter(Boolean).join("+") || "无"}`);

  // ② 控制图 + 邻居边条(不透明)
  const raw = Buffer.alloc(N * N * 3);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const [r, gg, b] = PALETTE[g[y][x]];
    const i = (y * N + x) * 3;
    raw[i] = r; raw[i + 1] = gg; raw[i + 2] = b;
  }
  let condition = await sharp(raw, { raw: { width: N, height: N, channels: 3 } }).resize(1024, 1024, { kernel: "nearest" }).png().toBuffer();
  const bandPx = Math.round((OV / N) * 1024);
  const strips = [];
  if (west) {
    const wArt = await sharp(readFileSync(west.art)).resize(1024, 1024).png().toBuffer();
    strips.push({ buf: await sharp(wArt).extract({ left: 1024 - bandPx, top: 0, width: bandPx, height: 1024 }).png().toBuffer(), left: 0, top: 0, side: "left" });
  }
  if (north) {
    const nArt = await sharp(readFileSync(north.art)).resize(1024, 1024).png().toBuffer();
    strips.push({ buf: await sharp(nArt).extract({ left: 0, top: 1024 - bandPx, width: 1024, height: bandPx }).png().toBuffer(), left: 0, top: 0, side: "top" });
  }
  condition = await sharp(condition).composite(strips.map((s) => ({ input: s.buf, left: s.left, top: s.top }))).png().toBuffer();
  writeFileSync(join(outDir, "condition.png"), condition);

  // ③ 出图
  const stripDesc = [west && "最左侧", north && "最顶部"].filter(Boolean).join("与");
  const prompt = [
    `参考图是「混合条件图」:${stripDesc}各有一条很窄的真实地图边条(约3%,相邻地块边缘的定稿像素),其余为纯色语义结构控制图。`,
    `【边条·最高优先级】边条原样保留不要重画;本图内容从边条向内无缝延续——边条里的道路/水面/步道在其内侧以相同位置宽度继续,地面材质亮度与边条一致,衔接处不得出现明暗分界线。`,
    PROMPT_LEGEND,
    `【场景身份】${flavor || desc}`,
    PROMPT_RULES,
  ].join(" ");
  let art;
  if (process.env.WORLDGEN_FAKE === "1") {
    art = condition; // 离线:直接用条件图当美术占位(结构/碰撞/portal 流程照常可测)
  } else {
    art = await callImage(prompt, condition, outDir, cell);
  }
  art = await sharp(art).resize(1024, 1024).png().toBuffer();

  // ④ 边条硬恢复 + 内缘 16px 羽化
  const F = 16;
  for (const s of strips) {
    const { data, info } = await sharp(s.buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
      let a = 255;
      if (s.side === "left" && x >= info.width - F) a = Math.round(255 * (info.width - x) / F);
      if (s.side === "top" && y >= info.height - F) a = Math.round(255 * (info.height - y) / F);
      const i = (y * info.width + x) * 4 + 3;
      data[i] = Math.min(data[i], a);
    }
    const feathered = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
    art = await sharp(art).composite([{ input: feathered, left: s.left, top: s.top }]).png().toBuffer();
  }
  writeFileSync(join(runDir, "tiles", `${cell}.png`), art);

  // 碰撞叠加验收图
  const cs = 1024 / N, rects = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (collision[y][x] === 1) rects.push(`<rect x="${x * cs}" y="${y * cs}" width="${cs}" height="${cs}" fill="rgba(255,30,30,0.45)"/>`);
  const svg = Buffer.from(`<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">${rects.join("")}</svg>`);
  writeFileSync(join(outDir, "_overlay.png"), await sharp(art).composite([{ input: svg }]).png().toBuffer());
  console.log(`[pipeline] ✓ ${cell} 完成 -> tiles/${cell}.png(验收:gen/${cell}/_overlay.png)`);
}

// ============ portals:贴边式 portal(全部相邻对) ============
export function patchPortals({ runDir, worldId }) {
  const worldPath = join(__dirname, "../../output/worlds", worldId, "config/world.json");
  const w = JSON.parse(readFileSync(worldPath, "utf8"));
  const grids = {};
  for (const m2 of w.maps) {
    const p = join(runDir, "walk", m2.id, "05-walkable-grid.json");
    if (existsSync(p)) grids[m2.id] = JSON.parse(readFileSync(p, "utf8")).grid;
    else console.warn(`[pipeline] ${m2.id} 无 walkgrid(未生成的占位格)→ 跳过其 portal`);
  }
  const cellRC = (id) => id.match(/^cell_(\d+)_(\d+)$/).slice(1).map(Number);
  const edges = [];
  function crossings(hits) {
    const cl = []; let s = -1;
    for (let t = 0; t <= N; t++) { const on = t < N && hits[t]; if (on && s === -1) s = t; if (!on && s !== -1) { cl.push({ s, e: t - 1, w: t - s }); s = -1; } }
    return cl.filter((c) => c.w >= 2).sort((a, b) => b.w - a.w).slice(0, 2);
  }
  for (const a of w.maps) for (const b of w.maps) {
    if (!grids[a.id] || !grids[b.id]) continue;
    const [ra, ca] = cellRC(a.id), [rb, cb] = cellRC(b.id);
    if (rb === ra && cb === ca + 1) { // a 的东邻是 b
      const hits = []; for (let r = 0; r < N; r++) hits.push(grids[a.id][r][N - 1] === 0 && grids[b.id][r][0] === 0);
      for (const c of crossings(hits)) {
        const py = (((c.s + c.e) / 2) * 16 + 8) | 0;
        edges.push({ fromMapId: a.id, toMapId: b.id, fromSide: "east", toSide: "west", fromPortal: { x: 1016, y: py }, toPortal: { x: 8, y: py } });
        edges.push({ fromMapId: b.id, toMapId: a.id, fromSide: "west", toSide: "east", fromPortal: { x: 8, y: py }, toPortal: { x: 1016, y: py } });
      }
    }
    if (cb === ca && rb === ra + 1) { // a 的南邻是 b
      const hits = []; for (let x = 0; x < N; x++) hits.push(grids[a.id][N - 1][x] === 0 && grids[b.id][0][x] === 0);
      for (const c of crossings(hits)) {
        const px = (((c.s + c.e) / 2) * 16 + 8) | 0;
        edges.push({ fromMapId: a.id, toMapId: b.id, fromSide: "south", toSide: "north", fromPortal: { x: px, y: 1016 }, toPortal: { x: px, y: 8 } });
        edges.push({ fromMapId: b.id, toMapId: a.id, fromSide: "north", toSide: "south", fromPortal: { x: px, y: 8 }, toPortal: { x: px, y: 1016 } });
      }
    }
  }
  w.mapGraph = edges;
  writeFileSync(worldPath, JSON.stringify(w, null, 1));
  console.log(`[pipeline] ✓ portal 补丁:${edges.length / 2} 对`);
}

// ============ auto:LLM 决定主题/区名/场景描述 → expand → 更新世界 → rebuild → portals ============
async function decideTheme({ worldDesign, layout, cell, neighbors, seed }) {
  const themeKeys = Object.keys(THEMES);
  const offline = process.env.WORLDGEN_FAKE === "1" || !process.env.ORCHESTRATOR_API_KEY;
  if (!offline) {
    try {
      const { chatJSON } = await import("../../orchestrator/src/models/llm-client.mjs");
      const nbDesc = neighbors.map((n) => `${n.dir}邻「${n.area}」:${n.content}`).join("\n") || "(无已知邻居)";
      const out = await chatJSON({
        systemMessage: "You are a cyberpunk city district designer. Always respond with valid JSON.",
        userMessage: [
          `世界:「${worldDesign.worldName}」——${worldDesign.worldDescription}`,
          `画风:${worldDesign.globalStyle?.era || "赛博朋克夜城"}。已有街区:`,
          Object.entries(layout.cells || {}).map(([k, c]) => `${k}=${c.area}`).join(", "),
          `现要为新地块 ${cell} 选定内容。它的直接邻居:\n${nbDesc}`,
          `可用结构主题(必须从中选一个):${themeKeys.join(" / ")}。market=街区/夜市/商业类布局;shipyard=运河水域/码头工业类布局(仅当邻居有水系延续时才选)。`,
          `输出 JSON(仅 JSON):{"theme":"主题键","name":"简短区名(中文,有画面感)","flavor":"1-3 句场景身份描述——写清这一块是什么地方、有什么标志性内容,供图像模型渲染氛围(正上方俯视、无人物)"}`,
          `要求:与邻居世界观自然递进,不与已有区重复;若西/北邻居有运河水面贴边,主题必须选 shipyard 以延续水系。`,
        ].join("\n"),
        temperature: 0.7,
        logStep: "pipeline-auto-theme",
      });
      if (out && themeKeys.includes(out.theme) && out.name && out.flavor) return out;
      console.warn("[pipeline] LLM 输出不合规,回退确定性主题");
    } catch (e) {
      console.warn("[pipeline] LLM 决策失败(", e.message, ")→ 确定性兜底");
    }
  }
  // 确定性兜底:邻居有水 → shipyard,否则 market
  const hasWaterEdge = neighbors.some((n) => n.hasWater);
  const theme = hasWaterEdge ? "shipyard" : "market";
  return { theme, name: `${cell.replace("cell_", "")} 区`, flavor: "" };
}

export async function autoExpand({ runDir, worldId, cell, seed = 42 }) {
  const m = /^cell_(\d+)_(\d+)$/.exec(cell);
  if (!m) throw new Error("cell 格式应为 cell_R_C");
  const [row, col] = [Number(m[1]), Number(m[2])];
  const wdPath = join(runDir, "world-design.json");
  const lyPath = join(runDir, "layout.json");
  const worldDesign = JSON.parse(readFileSync(wdPath, "utf8"));
  const layout = JSON.parse(readFileSync(lyPath, "utf8"));
  if (layout.cells?.[cell]) throw new Error(`${cell} 已存在`);

  // 邻居上下文(含"贴边是否有水"→ 主题约束)
  const neighbors = [];
  for (const [dir, r, c] of [["西", row, col - 1], ["北", row - 1, col]]) {
    const key = `cell_${r}_${c}`;
    const sPath = join(runDir, "struct", `${key}.json`);
    if (!existsSync(sPath)) continue;
    const sem = JSON.parse(readFileSync(sPath, "utf8")).semantic;
    const hasWater = dir === "西"
      ? sem.some((rowArr) => rowArr[N - 1] === C.WATER)
      : sem[N - 1].includes(C.WATER);
    const lc = layout.cells?.[key] || {};
    neighbors.push({ dir, area: lc.area || key, content: lc.content || "", hasWater });
  }
  if (!neighbors.length) throw new Error("新块必须有已存在的西/北邻居");

  const decision = await decideTheme({ worldDesign, layout, cell, neighbors, seed });
  console.log(`[pipeline/auto] ${cell} ← LLM 决策:theme=${decision.theme} 区名=${decision.name}`);

  await expandTile({ runDir, cell, theme: decision.theme, seed, flavor: decision.flavor });

  // 更新 world-design(网格尺寸/地点)与 layout
  worldDesign.gridRows = Math.max(worldDesign.gridRows, row + 1);
  worldDesign.gridCols = Math.max(worldDesign.gridCols, col + 1);
  worldDesign.locations = worldDesign.locations || [];
  worldDesign.locations.push({ id: cell, name: decision.name, theme: decision.theme, keyFeatures: [] });
  layout.cells[cell] = {
    area: decision.name,
    content: decision.flavor || `${decision.name}(${decision.theme})`,
    characters: [],
    edgeNotes: neighbors.map((n) => `${n.dir}接${n.area}`).join(";"),
  };
  writeFileSync(wdPath, JSON.stringify(worldDesign, null, 2));
  writeFileSync(lyPath, JSON.stringify(layout, null, 2));

  // 组装 + portal
  const { runBuild } = await import("./build-world.mjs");
  await runBuild({ runDir, worldId });
  patchPortals({ runDir, worldId });
  console.log(`[pipeline/auto] ✓ ${cell}「${decision.name}」已入世界 ${worldId}。重启服务端生效:`);
  console.log(`  WORLD_DIR=".../output/worlds/${worldId}" PORT=3100 npx tsx server/src/index.ts`);
}

// ============ CLI ============
const [cmd, ...args] = process.argv.slice(2);
const isMain = process.argv[1] && process.argv[1].endsWith("structure-pipeline.mjs");
if (isMain) {
  if (cmd === "expand") {
    const [runDir, cell, theme, seed] = args;
    if (!KEY) { console.error("✗ 未设置 APIMART_API_KEY"); process.exit(1); }
    await expandTile({ runDir, cell, theme, seed: Number(seed || 42) }).catch((e) => { console.error("✗", e.message); process.exit(1); });
  } else if (cmd === "portals") {
    const [runDir, worldId] = args;
    patchPortals({ runDir, worldId });
  } else if (cmd === "auto") {
    const [runDir, worldId, cell, seed] = args;
    if (process.env.WORLDGEN_FAKE !== "1" && !KEY) { console.error("✗ 未设置 APIMART_API_KEY(离线测试置 WORLDGEN_FAKE=1)"); process.exit(1); }
    await autoExpand({ runDir, worldId, cell, seed: Number(seed || 42) }).catch((e) => { console.error("✗", e.message); process.exit(1); });
  } else {
    console.error("用法: structure-pipeline.mjs <expand|portals> …");
    process.exit(1);
  }
}
