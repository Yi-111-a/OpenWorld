# 011 — 九宫格世界：内容丰富化 + 可玩 bundle 桥

把"结构优先 / 所见即所走"的九宫格管线，从"只有 kind 的稀疏程序化"升级为**预算驱动的丰富内容**，
并补上"grid → 可直接进 WorldX 游玩的多图 bundle"这一缺口。产品形态已定为**分块 + 传送门**（不做跨块像素无缝）。
评价与设计见 [docs/grid-world-content-and-bundle.md](../docs/grid-world-content-and-bundle.md)、决策见 ADR-0011。

**总红线：**
- **LLM 永不直接改权威状态**（`WX-SEC-REQ-001`）：LLM 只产 `design.json`；内容/位置/碰撞/传送口由确定性纯函数导出。
- **离线可验证**：新增逻辑纯函数、无 sharp / 无网络，进 root vitest；`npm run verify` 离线全绿。
- **确定性**：同 `design` → `buildGridLayout` 逐字节一致（坐标种子伪随机，无 `Math.random` / 无挂钟）。
- **不破坏既有**：`grid-world.test.ts` 全部不变量继续成立；单图世界仍正常加载。

---

### WX-GEN-REQ-007 区域内容预算 + 富集确定性布局
**状态：** approved
**描述：** 为 8 种 `kind` 各定一份**内容预算**（`buildings` / `structures` / `props` / `vegetation` 的 `[min,max]` 数量区间，
见 `generators/map/src/grid-content.mjs#CONTENT_BUDGETS`）。纯函数 `planCellContent(cell, blk)` 按预算**确定性**（坐标种子伪随机、
无挂钟/无 `Math.random`）选定每格内容的**具体类型、数量与摆放坐标**，并避开"传送走廊"（各连通边中点 → 格心的主路带）。
`buildGridLayout` 据此把内容**摆进 typed 网格**（建筑=墙框+地板+朝路开门；摊位 `STALL`/推车 `PROP` 沿路边；花木/石铺其余），
**最后再刻主路/传送走廊**（路面权威覆盖，保证穿行不被堵）。新增 tile：`STALL`(9, 可走)、`PROP`(10, 阻挡)。
**验收：**
- WX-GEN-AC-007：
  ① **确定性**：同一 `design` 两次 `buildGridLayout` 的 `grid` / `portals` 逐字节一致；
  ② **预算达标**：每格实际落地的内容数量落在该 `kind` 预算 `[min,max]` 内（buildings/structures/props/vegetation 各类分别校验），
     且**无任一格为纯空地**（每格内容覆盖率 ≥ 该 kind 下限）；
  ③ **主路不被堵**：在每格内，从格心 flood-fill 可走集合**能到达该格所有连通边的中点**（传送口在格内可达）；
  ④ **不变量保持**：`grid-world.test.ts` 既有断言（尺寸 192 / 全连通 / 中央水景格含 `WATER` 与 `FLOOR` / 碰撞=WALKABLE）全部仍通过。
**测试映射：** WX-GEN-TEST-007
**证据要求：** `grid-content` + `grid-world` 单测报告 + 离线 `verify` 日志 + 一张确定性富集草图（`grid-sketch.png`）。

### WX-GEN-REQ-008 内容密度校验（量化、可进 CI）
**状态：** approved
**描述：** 纯函数 `validateContentDensity(layout)` 对 `buildGridLayout` 产物量化校验并给出可读报告：
每格 ① 内容覆盖率（非草/非路/非桥 tile 占比）落在 `[下限, 上限]`；② 子区填充率：把每格切 4×4=16 个子区，
含内容的子区数 ≥ 阈值（杜绝大空白象限）；③ 格内可走连通：从格心 flood-fill 覆盖该格主要可走区，并达全部连通边中点。
返回 `{ ok, perCell:[{id,coverage,filledSubregions,reachableEdges,issues}], issues }`。
**验收：**
- WX-GEN-AC-008：
  ① **正向**：对标准 3×3 富集设计，`validateContentDensity` 返回 `ok===true`，每格 `filledSubregions ≥ 10`（共 16）、覆盖率在区间内；
  ② **负向**：构造一个含**纯空地格**（整格 GRASS）的 layout，校验返回 `ok===false`，且 `issues` 指名该格（覆盖率不足 / 空子区过多）；
  ③ **可达**：负向构造一个内部被实体围死、格心到不了某连通边中点的格 → `reachableEdges` 标记该边不可达、`ok===false`。
**测试映射：** WX-GEN-TEST-008
**证据要求：** 校验器正/负向单测报告。

### WX-MAP-REQ-014 grid → 可玩多图 bundle 桥（分块 + 传送门）
**状态：** approved
**描述：** 新增 `generators/map/src/grid-world-bundle.mjs`。纯函数 `buildGridMapDesign(design)`：把 N×N 九宫格 `design` 转成
`{ maps:[…], mapGraph:[…] }` —— **每格一张独立小地图**（id=`cell_<r>_<c>`，自带 `worldSize` / 由本格 64×64 typed 网格导出的
walkable grid / `mainAreaPoints` / `locations`），`connects` 的每条**双向**邻接 → `mapGraph` 两条有向边（含 `fromSide/toSide` 与
落在各边可走中点的 `fromPortal/toPortal`）。`writeGridWorld(design, outDir)`：写出与 `writeMultiMapWorld` **同形**的可玩 bundle
（`map/<id>/{05-walkable-grid.json,06-background.png,06-final.tmj}` + `config/world.json`(maps[]+mapGraph) + `config/scene.json`），
背景由本格 typed 网格**同源**程序化渲染（所见即所走），PNG 用内置确定性编码或 sharp（generators 上下文）。互动 anchor 仅作
**bundle 元数据**（region/element），不裁定语义。
**验收：**
- WX-MAP-AC-014：
  ① **图数与边**：3×3 设计 → `maps.length===9`；每条"双方互相声明"的相邻关系恰好产生**一对**方向相反的 `mapGraph` 边（`from→to` 与 `to→from`），
     单向声明不产生边；
  ② **传送口落在可走点**：每条边的 `fromPortal`/`toPortal` 像素坐标对应格在该图 walkable grid 上为**可走**（值 0），且位于声明的那条边一侧；
  ③ **同形可加载**：`writeGridWorld` 产出的 `config/world.json` 含 `maps[]`（每项有 `id/name/locations/mainAreaPoints/worldSize/assets`）与
     `mapGraph[]`，结构与既有多图 bundle 一致（被既有多图加载校验接受）；
  ④ **确定性**：同一 `design` 两次 `buildGridMapDesign` 返回深相等（含 portal 坐标）。
**测试映射：** WX-MAP-TEST-014
**证据要求：** `grid-world-bundle` 单测报告 + 一份 `writeGridWorld` 产出的 `world.json`（结构对照）。

---

## 明确不做（本期边界）
- 跨块像素无缝（overlap 模板 / 受保护像素恢复 / 接缝审查）：分块传送形态下不需要；属未来连续大世界，届时**扩展** `seam-conditioning.mjs`。
- 互动 anchor 落成商店/NPC/宝箱/战斗区的语义裁定：由服务端/领域负责，generator 只输出元数据。
- 真实出图 / VLM 审查 / ID 控制图：env 门控、不进 CI；本期只产确定性草图，真实生图由用户验收。
