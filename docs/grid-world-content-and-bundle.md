# 九宫格世界：内容丰富化 + 可玩 bundle 桥（评价 + 设计 + 计划）

> 单一真相文档。把"地图太空"的方案评价、确定的产品形态、要落地的需求/验收、以及红线，集中在此。
> 关联：[GRID_WORLD.md](../generators/map/GRID_WORLD.md)、`spec/011-phase-grid-content-bundle.md`、`docs/adr/ADR-0011-grid-content-and-bundle.md`。

## 0. 背景与决策

用户提了一份很长的方案，核心主张："**LLM 决定内容清单 → 代码决定准确位置和碰撞 → AI 决定画风 → 重叠模板保证无缝**"，
用来同时解决两个问题：① 地图太空；② 地图接不上。

对照现有代码后的判断（评价）：

| 方案分块 | 评价 | 结论 |
|---|---|---|
| §1–7 内容预算层 | **方向正确、风险低、ROI 最高**。现状 `design.json` 的 cell 只有 `{row,col,area,kind,summary,connects}`，密度是按 `kind` 硬编码的程序化渲染，没有"几座楼/几个摊/几个互动点"的概念 → "地图太空"在语义层确实成立。 | **采纳，现在做。** |
| §8–12 FrameRonin 无缝上皮 | **大量重复造已有的轮子**：`generators/map/src/seam-conditioning.mjs` 注释第一行就是"无缝条件生成（FrameRonin 式）"，已有 `extractEdgeStrip` / `seamGenerationOrder` / `generateSeamlessQuad` / `reviewSeam` / 重试≤3 / 降级。而且与 `grid-world-skin.mjs` 里"块间是可传送独立地图、不强求跨块像素无缝"的**主动决定相反**。 | **不做。** 产品形态已定为"分块 + 传送门"（见下）。无缝是 PHASES.md 的 Phase 6 连续大世界目标，留作未来单独立项，且应**扩展** `seam-conditioning` 而非重写。 |
| §13 grid → 可玩 bundle | 真缺口：grid 管线现在只到草图/切块，不产 bundle。 | **采纳，现在做**，复用 `compose-worlds.mjs` / `multi-map-runner.mjs` 的 `portalOnSide` / `mapGraph` / bundle 形状，不另起炉灶。 |
| §7 语义/ID 草图 | ID 图作为 dev/QA 工具有价值，但三张控制图全上属过度工程。 | 富化色块草图 + 语义图例即可；ID 图列为后续可选。 |

**用户决策（本轮）**：九宫格产品形态 = **分块 + 传送门（沿用现状）**；本轮**只写代码不真实出图**，最后由用户实际生图验收。

## 1. 红线（继承全仓 + 本期补充）

- **LLM 输出永不直接改权威状态**（`WX-SEC-REQ-001`）：LLM 只产 `design.json`（每格摆什么 + 怎么连通）；
  网格/碰撞/传送口/内容位置全部由**确定性纯函数**导出。
- **离线可验证**：新增逻辑全部纯函数、无 sharp / 无网络，进 root vitest；`npm run verify` 离线全绿。
- **确定性**：同 `design` → `buildGridLayout` 逐字节一致（坐标种子伪随机，无 `Math.random` / 无挂钟）。
- **不破坏既有能力**：`grid-world.test.ts` 的不变量（尺寸 / 连通 / 水景格含 WATER+FLOOR / 碰撞=WALKABLE）继续成立；
  单图世界（`maps:[一个]`）仍正常加载。
- **向后兼容**：`design.json` 仍只需 `{row,col,area,kind,summary,connects}`；新字段（显式内容/密度）皆可选，缺省走预算兜底。

## 2. 要落地的三件事

### A. 区域内容预算（`WX-GEN-REQ-007`）
按 8 种 `kind` 各定一份**内容预算**（buildings / structures / props / vegetation 的数量区间）。
LLM 仍只选 `kind`，**代码按预算确定性地填充**——保证每格都"有东西"，不再有空格。

### B. 富集确定性布局 + 内容密度校验（`WX-GEN-REQ-007` / `WX-GEN-REQ-008`）
`buildGridLayout` 把预算驱动的内容**摆进 typed 网格**（建筑=墙框+地板+朝路开门；摊位/推车沿路边；花木铺满其余），
**最后再刻主路/传送走廊**（路面权威覆盖，保证穿行不被堵）。
`validateContentDensity(layout)` 量化校验：内容覆盖率、子区填充率（无大空白象限）、格内可走连通（传送口可达）。

### C. grid → 可玩多图 bundle 桥（`WX-MAP-REQ-014`）
新增 `grid-world-bundle.mjs`：每格 → 一张独立小地图（用本格 64×64 碰撞 + 同源背景），
`connects` → `mapGraph` 双向边，传送口落到各边可走中点。产出与 `writeMultiMapWorld` 同形的 bundle，可直接进 WorldX 游玩。

## 3. 新增 tile 类型（仅追加，不改既有语义）

| 值 | 名 | 可走 | 颜色（草图/出皮图例） | 用途 |
|---|---|---|---|---|
| 9 | `STALL` | 是 | 橙棕 | 摊位/棚（视觉密度，玩家可贴近交易） |
| 10 | `PROP` | 否 | 暖棕灰 | 推车/木桶/木箱/大灯（实体装饰，阻挡） |

既有 0–8 不变；`WALKABLE` 追加 `STALL`；`PALETTE` 追加 9/10；草图与出皮图例同步。

## 4. 开发顺序（本轮全做）

1. 本文档 + `spec/011` + `ADR-0011`（规格先行，红线/验收量化）。
2. `grid-content.mjs`：预算 + `planCellContent`（纯）+ `validateContentDensity`（纯）。
3. `grid-world.mjs`：renderCell 改为内容驱动（新 tile + 预算密度），保不变量；最后刻路。
4. `grid-world-cli.mjs` / `grid-world-skin.mjs`：新 tile 的色块 + 出皮图例同步（让实际生图读到更繁华的草图）。
5. `test/grid-content.test.ts`：预算达标 / 密度阈值 / 确定性 / 主路不被堵 / 负向空格被判失败。
6. `grid-world-bundle.mjs`：`buildGridMapDesign`（纯）+ `writeGridWorld`（写 bundle，用 sharp/内置 PNG）。
7. `test/grid-world-bundle.test.ts`：9 图 / 双向边 / 传送口在可走点 / 单格兼容。
8. 追踪矩阵 + tasks + status + 证据。
9. `npm test` 离线全绿。

## 5. 明确不做（本轮）

- §8–12 跨块像素无缝（overlap 模板 / 受保护像素恢复 / 接缝审查）——分块传送形态下多余；属未来 Phase 6 连续大世界，
  届时**扩展** `seam-conditioning.mjs`，不新写 `overlap-template.mjs` / `seam-core.mjs`。
- 互动点落成"商店/NPC/宝箱/战斗区"的语义裁定——generator 只输出 anchor **元数据进 bundle**，含义由服务端/领域决定。
- 独立 ID 控制图 + VLM "漏画审查"——列为后续可选 dev/QA 工具。
- 真实出图——env 门控、不进 CI；本轮只产确定性草图，用户自行验收生图。
