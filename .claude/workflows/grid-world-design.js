// 九宫格世界设计（可复用，任意世界）：3 候选 → 评审 → 连通校验 → 返回 design.json
// 用法：Workflow({ name: "grid-world-design", args: { prompt: "一句话世界", n: 3 } })
// 产物（return）= { worldName, paletteHint, cells:[{row,col,area,kind,summary,connects}] }，
// 存成 design.json 后交给 generators/map/src/grid-world-cli.mjs 渲染（见 generators/map/GRID_WORLD.md）。
export const meta = {
  name: "grid-world-design",
  description: "设计 N×N 九宫格世界：每格填满 + 全连通（候选→评审→连通校验）",
  phases: [
    { title: "Design", detail: "3 份候选（不同侧重）" },
    { title: "Judge", detail: "评审选最佳" },
    { title: "Verify", detail: "连通性 + 填满校验与修复" },
  ],
};

const prompt = (args && args.prompt) || "一个适合社交模拟的小世界";
const n = (args && args.n) || 3;
const max = n - 1;
const count = n * n;

const CELL = {
  type: "object",
  required: ["row", "col", "area", "kind", "summary", "connects"],
  additionalProperties: false,
  properties: {
    row: { type: "integer", minimum: 0, maximum: max },
    col: { type: "integer", minimum: 0, maximum: max },
    area: { type: "string" },
    kind: { type: "string", enum: ["courtyard_building", "water_feature", "bamboo_grove", "flower_garden", "rockery_hill", "plaza_pavilion", "orchard", "path_garden"] },
    summary: { type: "string" },
    connects: { type: "array", items: { type: "string", enum: ["N", "S", "E", "W"] } },
  },
};
const GRID = {
  type: "object",
  required: ["worldName", "cells"],
  additionalProperties: false,
  properties: {
    worldName: { type: "string" },
    paletteHint: { type: "string" },
    cells: { type: "array", minItems: count, maxItems: count, items: CELL },
  },
};

const RULES =
  `为游戏设计一张 ${n}×${n} 九宫格世界地图。背景：${prompt}\n` +
  `玩家在格之间通过门/传送口穿行（每格一张独立小地图）。规则（务必满足）：\n` +
  `1) 恰好 ${count} 格：row=0..${max}（上→下），col=0..${max}（左→右），每个(row,col)各一格、不重不漏；\n` +
  `2) 每格必须是【填满的、有景物的区域】，绝不能有'空地'格；按主题起 area 名、选最贴切 kind；\n` +
  `3) 关键地标分配到不同格、贴合世界设定方位；其余格用主题合适景观填满；\n` +
  `4) 用 connects 声明每格与哪些相邻格(N/S/E/W)相通；\n` +
  `5) 【整张 ${n}×${n} 必须全连通】：相邻且双方都声明对方方向算一条边，从任一格能到任一格（无孤岛）；\n` +
  `6) kind 选最贴切的一种。只输出 JSON。\n本轮侧重：`;

phase("Design");
const angles = [
  "忠实世界设定优先：地标方位尽量贴合原设定/常识",
  "游戏动线优先：保证相邻格之间有路、玩家能逛遍全图",
  "景观密度优先：每格都有鲜明建筑或景物，绝无空格",
];
const raw = await parallel(
  angles.map((a, i) => () => agent(RULES + a, { label: `design:${i}`, phase: "Design", schema: GRID })),
);
const candidates = raw.filter(Boolean);

phase("Judge");
const judged = await agent(
  `下面是 ${candidates.length} 份"${n}×${n} 九宫格"设计候选(JSON)。评分：①是否都填满有景(无空地) ②是否全连通(每格可达) ③是否忠实世界设定 ④景物是否多样。\n` +
    `选综合最佳一份原样返回(可顺手修小问题)。候选：\n${JSON.stringify(candidates)}`,
  { label: "judge", phase: "Judge", schema: GRID },
);

phase("Verify");
const final = await agent(
  `校验并修复这份 ${n}×${n} 九宫格设计，返回最终 JSON：\n` +
    `A) 恰好 ${count} 格、覆盖 row0-${max}×col0-${max} 全部、无重复无缺漏无空地；\n` +
    `B) 连通性：把九宫格当无向图(仅当两相邻格【双方】都声明了对方方向才算边)，必须【全连通】；若有到不了的格，补上它与某相邻格的【双向】连接，直到从任一格能到任一格；\n` +
    `C) kind 合理、景物多样。\n设计：\n${JSON.stringify(judged)}`,
  { label: "verify", phase: "Verify", schema: GRID },
);

log(`九宫格设计完成：${final && final.worldName ? final.worldName : "?"}，${final && final.cells ? final.cells.length : 0} 格`);
return final;
