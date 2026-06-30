# ADR-0011 — 九宫格世界：内容丰富化 + 可玩 bundle 桥（分块 + 传送门）

状态：Accepted（2026-06-30）
关联：spec/011-phase-grid-content-bundle.md、docs/grid-world-content-and-bundle.md、GRID_WORLD.md、（前序）ADR-0006。

## 背景

九宫格管线（结构优先 / 所见即所走）已能"逐格填满 + 全连通"，但每格密度由 `kind` 硬编码程序化渲染，
没有"几座楼 / 几个摊 / 几个互动点"的概念 → 出图前的草图语义稀疏，AI 自然画出空旷场景（"地图太空"）。
另外 grid 管线只到草图/切块，**不产可玩 bundle**。

收到一份方案，主张："LLM 决定内容清单 → 代码决定位置和碰撞 → AI 决定画风 → 重叠模板保证无缝"，并大篇幅描述
FrameRonin 式跨块像素无缝上皮。

## 决策

1. **采纳"内容预算 + 确定性布局"**（方案 §1–7）：按 `kind` 定离散可摆物预算（buildings/structures/stalls/props），
   纯函数 `planCellContent` 确定性挑类型/数量/坐标并避开传送走廊；`buildGridLayout` 先铺底背景、再摆内容、**最后刻主路**
   （路面权威覆盖，保证穿行不被堵）；新增 tile `STALL`(可走) / `PROP`(阻挡)。新增量化校验 `validateContentDensity`。
2. **采纳"grid → 可玩 bundle 桥"**（方案 §13）：`grid-world-bundle.mjs` 每格 → 一张独立小地图（本格碰撞 + 同源背景），
   `connects` → `mapGraph` 双向边，传送口落各边可走中点，产出与 `writeMultiMapWorld` 同形的 bundle。
3. **不采纳跨块像素无缝**（方案 §8–12）：
   - 产品形态已定为**分块 + 传送门**（用户决策），块间靠传送口连，**不需要**跨块像素对齐；
   - 仓库已有 `seam-conditioning.mjs`（"FrameRonin 式"边条条件生成 + 接缝审查 + 重试 + 降级），方案此段属**重复造轮**；
   - 无缝是 PHASES.md 的 Phase 6 连续大世界目标，若将来要做应**扩展** `seam-conditioning.mjs`（2×2→N×N + overlap 模板 +
     受保护像素恢复），而非新写 `overlap-template.mjs` / `seam-core.mjs`。

## 备选方案

- **A：让 LLM 直接产坐标/数量**。否决：违反 `WX-SEC-REQ-001`（LLM 不产权威坐标）+ 破坏确定性/可复现。
- **B：现在就做跨块无缝**。否决：与"分块+传送门"形态不匹配，徒增复杂度；且与既有 seam-conditioning 重复。
- **C（采纳）：内容预算确定性填充 + bundle 桥，无缝留作未来扩展**。最小风险、即时解决"太空"、不破坏既有能力。

## 后果

- 正面：每格不再空旷（确定性、零出图成本即可验收草图）；grid 世界可直接进游戏穿行；全程确定性、离线可测、进 CI。
- 代价：`buildGridLayout` 渲染逻辑变厚（背景 + 内容 + 刻路三段）；新增两个 tile 需同步草图/出皮图例。
- 约束保持：领域零依赖；LLM 只产 design；内容/碰撞/传送口纯函数导出；互动 anchor 仅作 bundle 元数据；真实出图 env 门控、不进 CI。
