# Phase 11 证据 — 九宫格内容丰富化 + 可玩 bundle 桥

对应需求：WX-GEN-REQ-007（内容预算+富集布局）、WX-GEN-REQ-008（密度校验）、WX-MAP-REQ-014（grid→可玩 bundle 桥）。
规格：`spec/011-phase-grid-content-bundle.md`；设计/评价：`docs/grid-world-content-and-bundle.md`；决策：`docs/adr/ADR-0011-grid-content-and-bundle.md`。

## 实现
- `generators/map/src/grid-content.mjs`（新）：内容词汇表（含新 tile STALL=9 可走 / PROP=10 阻挡）、`CONTENT_BUDGETS`、
  纯函数 `planCellContent`（确定性挑类型/数量/坐标，避开传送走廊）、`validateContentDensity`（覆盖率/子区填充/格内可走连通）。
- `generators/map/src/grid-world.mjs`（改）：renderCell 改为「① kind 铺底 → ② 摆离散内容 → ③ 最后刻主路」；
  内容词汇表从 grid-content 导入并再导出（向后兼容既有 import）。
- `generators/map/src/grid-world-bundle.mjs`（新）：`buildGridMapDesign`（每格→一图 + connects→mapGraph 双向边 + 传送口落可走中点）、
  `writeGridWorld`（写与 writeMultiMapWorld 同形的可玩 bundle）。
- `generators/map/src/grid-world-skin.mjs`（改）：出皮图例新增「摊位棚=橙；推车/木桶/木箱=暖棕灰」。
- `generators/map/src/multi-map-runner.mjs`（改）：导出 `encodePng` 供 bundle 桥复用（确定性 PNG，无 sharp）。

## 测试（行为断言，离线确定性）
- `test/grid-content.test.ts`（8 例）：新 tile 语义、确定性逐字节、每格预算达标、无空地+子区填充≥10、主路可达、anchors 齐备、
  负向（纯空地格判失败 / 格心到不了连通边判失败）。
- `test/grid-world-bundle.test.ts`（6 例）：3×3→9 图、双向边成对+无重复、单向声明不成边+孤岛不入边、
  传送口落可走格且在声明边一侧、确定性深相等、单格兼容、writeGridWorld 落盘 world.json 同形。

## 运行证据
- `npm run verify`（离线、无 LLM/图像 key、无外网）：structure / trace-links / server+client typecheck / **59 文件 373 测试全绿**，exit 0。
- `artifacts/sketch-report.txt`：`grid-world-cli` 对「北宋汴京」3×3 设计 → 传送口 24、阻挡 9%、传送口图 9 格/12 边「✓ 全连通」。
- `artifacts/grid-sketch.png`：确定性富集结构草图（建筑+门、三处市集广场+摊位、水景架桥、花苑），不再「太空」。
- `artifacts/bundle/`：`writeGridWorld` 产出的完整可玩 bundle —— `config/world.json` 含 maps[9]+mapGraph[24]，
  courtyard 图带建筑 region，plaza 图（cell_1_1）四向主路通边、传送口落路上。

## 红线遵守
- LLM 只产 design；内容/碰撞/传送口/坐标全部纯函数确定性导出（无挂钟/无 Math.random）。
- 既有不变量与全部既有测试零回归（`grid-world.test.ts` 仍 6 例全过）。
- 真实出图未触发（env 门控、不进 CI）；本期只产确定性草图与 bundle，真实生图由用户验收。
