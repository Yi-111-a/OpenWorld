// generators/map/src/grid-bridges.mjs
// 桥梁一等结构对象：从最终 grid 中检测「桥跨」——把连续的 T.BRIDGE 格聚类成带
//   id / center / dir / width / length / crossedWaterIds / roadEnds / endsConnected
// 的结构对象。纯函数、确定性（固定扫描序 + BFS，无随机 / 无挂钟 / 无 sharp / 无 IO）。
//
// 背景：此前桥只是「道路刷过水面时 WATER→BRIDGE 的副作用瓦片」，没有任何对象/元数据——图像模型
// 只能把褐色当成一个孤立色块，无法理解「road 跨越 water 变成 bridge」这一结构关系（于是常把桥画成
// 路边装饰、断桥、或让黄色路继续穿过河）。本模块在确定性阶段把桥物化为可枚举的结构对象，供：
//   (a) 语义分层渲染（单独的桥 mask 层）；(b) 图像提示词（明确桥=跨水的路段本身）；
//   (c) 确定性校验测试（无桥不得跨水、桥必覆盖水、桥两端接路/可走地）。
//
// 红线：纯只读检测（绝不修改 grid）；桥仍是玩法真值的一部分（由确定性 blueprint 产出），
//   绝不由图像模型决定；不引入 sharp/IO/随机/挂钟。

import { T, WALKABLE } from "./grid-content.mjs";

const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
// 8 邻域用于「桥面聚类」：河多为斜向，圆盘刷路跨斜河会留下阶梯状（对角相邻）的桥面格——
// 对角相邻的这些格属于同一座桥，必须 8 连通合并，否则一座斜桥会被拆成十几个单格「碎桥」。
const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const idx = (x, y, w) => y * w + x;

// 水体连通分量标号（4 连通）。返回 { comp: Int32Array(-1 为非水), count }。
// 用途：给每座桥记录它所跨越的水体分量 id（crossedWaterIds），使「桥↔水体」成为可寻址的关系。
function labelWaterComponents(grid, gridW, gridH) {
  const comp = new Int32Array(gridW * gridH).fill(-1);
  let count = 0;
  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      if (grid[y][x] !== T.WATER || comp[idx(x, y, gridW)] !== -1) continue;
      const id = count++;
      const q = [[x, y]];
      comp[idx(x, y, gridW)] = id;
      let qi = 0;
      while (qi < q.length) {
        const [cx, cy] = q[qi++];
        for (const [dx, dy] of N4) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= gridW || ny >= gridH) continue;
          if (grid[ny][nx] !== T.WATER) continue;
          const k = idx(nx, ny, gridW);
          if (comp[k] !== -1) continue;
          comp[k] = id;
          q.push([nx, ny]);
        }
      }
    }
  }
  return { comp, count };
}

// 「陆地可走接岸」判定：该邻格是可走（WALKABLE）但既不是桥也不是水——即桥面两端应当落在的引道/地面。
function isLandApproach(v) {
  return WALKABLE.has(v) && v !== T.BRIDGE && v !== T.WATER;
}

/**
 * 从最终 grid 检测所有桥跨，聚类成结构对象。
 *
 * @param {number[][]} grid  world×world 的 T.* 瓦片网格（只读）
 * @param {object} [opts]
 * @param {number} [opts.blk]  每 tile 边长（格）；给出则为每桥标注它覆盖的 tile 列表
 * @param {Set<number>} [opts.waterSet]  「刷路前」的原始水体格集合（y*gridW+x），由 terrain.paintTerrain 产出。
 *   桥面格是「路刷过原水面」得来的，本身已不再是 T.WATER；用原始水集判定某桥是否真的跨越过水体
 *   （区分真正的跨水桥 vs. ⑥.5 把岸边路顺带转成的装饰性桥格）。缺省时退化为「是否邻接现存 T.WATER」。
 * @returns {Array<object>}  桥对象数组，按 (center.y, center.x) 稳定排序、重新编号 bridge-0..N。
 */
export function detectBridges(grid, opts = {}) {
  const gridH = grid.length;
  const gridW = gridH ? grid[0].length : 0;
  const blk = opts.blk || 0;
  const waterSet = opts.waterSet || null;
  const { comp: waterComp } = labelWaterComponents(grid, gridW, gridH);

  const visited = new Uint8Array(gridW * gridH);
  const bridges = [];

  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      if (grid[y][x] !== T.BRIDGE || visited[idx(x, y, gridW)]) continue;

      // —— 1) BFS 聚类连续桥面格（8 连通，合并斜桥的阶梯状对角格）——
      const cells = [];
      const q = [[x, y]];
      visited[idx(x, y, gridW)] = 1;
      let qi = 0;
      while (qi < q.length) {
        const [cx, cy] = q[qi++];
        cells.push([cx, cy]);
        for (const [dx, dy] of N8) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= gridW || ny >= gridH) continue;
          if (grid[ny][nx] !== T.BRIDGE) continue;
          const k = idx(nx, ny, gridW);
          if (visited[k]) continue;
          visited[k] = 1;
          q.push([nx, ny]);
        }
      }

      // —— 2) 包围盒 / 质心 / 朝向 / 尺寸 ——
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, sx = 0, sy = 0;
      for (const [cx, cy] of cells) {
        if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
        sx += cx; sy += cy;
      }
      const bboxW = maxX - minX + 1, bboxH = maxY - minY + 1;
      const dir = bboxW >= bboxH ? "H" : "V";   // 主轴：水平跨 or 垂直跨
      const length = dir === "H" ? bboxW : bboxH; // 沿主轴的跨度
      const width = dir === "H" ? bboxH : bboxW;  // 垂直主轴的桥宽
      const center = { x: Math.round(sx / cells.length), y: Math.round(sy / cells.length) };

      // —— 3) 邻接分析：跨越的水体 + 两端接岸 + 接路 ——
      const crossedWaterIds = new Set();
      const roadEnds = [];
      let waterAdjacent = 0;
      let crossesFormerWater = false;
      let lowEndLand = false, highEndLand = false; // 主轴低/高端是否接可走陆地（引道）
      for (const [cx, cy] of cells) {
        if (waterSet && waterSet.has(idx(cx, cy, gridW))) crossesFormerWater = true;
        for (const [dx, dy] of N4) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= gridW || ny >= gridH) continue;
          const nv = grid[ny][nx];
          if (nv === T.WATER) {
            waterAdjacent++;
            const wc = waterComp[idx(nx, ny, gridW)];
            if (wc >= 0) crossedWaterIds.add(wc);
          } else if (nv === T.ROAD) {
            roadEnds.push({ x: nx, y: ny });
          }
          if (isLandApproach(nv)) {
            if (dir === "H") { if (nx <= minX) lowEndLand = true; if (nx >= maxX) highEndLand = true; }
            else { if (ny <= minY) lowEndLand = true; if (ny >= maxY) highEndLand = true; }
          }
        }
      }
      const crossesWater = crossesFormerWater || crossedWaterIds.size > 0 || waterAdjacent > 0;
      const endsConnected = (lowEndLand ? 1 : 0) + (highEndLand ? 1 : 0);

      // —— 4) 覆盖的 tile 列表（可选） ——
      const tileSet = new Set();
      if (blk > 0) for (const [cx, cy] of cells) tileSet.add(`${Math.floor(cy / blk)},${Math.floor(cx / blk)}`);

      bridges.push({
        id: "",             // 排序后统一赋值
        type: "bridge",
        center,
        dir,
        angleDeg: dir === "H" ? 0 : 90,
        width,
        length,
        cellCount: cells.length,
        bbox: { minX, minY, maxX, maxY },
        crossesWater,
        crossedWaterIds: [...crossedWaterIds].sort((a, b) => a - b),
        waterAdjacent,
        connectedRoadCount: roadEnds.length,
        endsConnected,        // 0/1/2：主轴两端各是否接可走陆地引道
        valid: crossesWater && endsConnected === 2, // 「合法桥跨」：既跨水、两端又都接岸
        tiles: [...tileSet].sort(),
      });
    }
  }

  // 稳定排序 + 重新编号（确定性：与扫描起点无关）。
  bridges.sort((a, b) => (a.center.y - b.center.y) || (a.center.x - b.center.x));
  bridges.forEach((b, i) => { b.id = `bridge-${i}`; });
  return bridges;
}

/**
 * 确定性结构校验：返回一组「桥/路/水」不变量的违例列表（空数组 = 全部通过）。
 * 供测试与生成期自检共用，不抛异常、只报告。
 *
 * 检查项：
 *   R1 无桥跨水：任何 T.ROAD 不得 4-邻接 T.WATER（跨水处必须是桥，不是路）。
 *   R2 桥必跨水：每座检测到的桥都应 crossesWater（否则是悬空/装饰性桥面）。
 *   R3 桥两端接岸：每座桥主轴两端都应接可走陆地（endsConnected===2）。
 *
 * @param {number[][]} grid
 * @param {Array<object>} bridges  detectBridges 的输出
 * @returns {Array<{rule:string, detail:string}>}
 */
export function validateBridges(grid, bridges) {
  const gridH = grid.length;
  const gridW = gridH ? grid[0].length : 0;
  const violations = [];

  // R1：路不得直接贴水。
  let roadTouchingWater = 0;
  const sample = [];
  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      if (grid[y][x] !== T.ROAD) continue;
      const touches = (x > 0 && grid[y][x - 1] === T.WATER) || (x < gridW - 1 && grid[y][x + 1] === T.WATER)
        || (y > 0 && grid[y - 1][x] === T.WATER) || (y < gridH - 1 && grid[y + 1][x] === T.WATER);
      if (touches) { roadTouchingWater++; if (sample.length < 5) sample.push(`(${x},${y})`); }
    }
  }
  if (roadTouchingWater > 0) {
    violations.push({ rule: "R1-no-road-crosses-water", detail: `${roadTouchingWater} 处 ROAD 直接贴 WATER（应为桥）：${sample.join(",")}` });
  }

  // R2 / R3：逐桥检查。
  for (const b of bridges) {
    if (!b.crossesWater) violations.push({ rule: "R2-bridge-must-cross-water", detail: `${b.id} @${b.center.x},${b.center.y} 未跨越任何水体` });
    if (b.endsConnected < 2) violations.push({ rule: "R3-bridge-ends-connected", detail: `${b.id} @${b.center.x},${b.center.y} 只有 ${b.endsConnected}/2 端接可走陆地` });
  }

  return violations;
}
