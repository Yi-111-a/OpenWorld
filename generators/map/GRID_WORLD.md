# 九宫格世界生成管线（结构优先 / 所见即所走）

把"一句话 → 一张大地图"做成**可复现、可再次生成**的标准流程。核心原则：
**AI 只产创意数据（每格摆什么 + 怎么连通），结构（网格/碰撞/传送口）由确定性代码导出，最后才出皮。**
这样既要 AI 的好看，又有"全连通、不卡墙、所见即所走"的铁保证。

## 管线五步

| 步 | 做什么 | 谁来做 | 产物 |
|---|---|---|---|
| 1 | 设计 N×N 九宫格：逐格填满 + 声明 connects + 全连通 | **AI**（工作流 `grid-world-design` / 提示词 `prompts/grid-design.md`） | `design.json` |
| 2 | `design.json` → typed 网格 + 碰撞 + 传送口 + 连通性 | **确定性代码** `src/grid-world.mjs#buildGridLayout` | layout（内存） |
| 3 | 渲染结构草图 + 切块 + 连通性报告 | `src/grid-world-cli.mjs`（sharp） | `grid-sketch.png` + `block-r-c.png` |
| 4 | 逐块按草图裁剪 img2img 上皮（风格用 `paletteHint`） | Seedream（env 门控，不进 CI） | 每块美术皮 |
| 5 | 路面/传送口叠加；碰撞用第 2 步 | 客户端/服务端既有机制 | 可玩 |

红线：第 1 步 LLM 输出**永不直接当权威**；第 2 步纯函数确定性（同 `design` → 同字节）；第 4 步真实出图 env 门控、可降级、不进 CI、不泄漏 key。

## 再次生成（两条命令）

1) 让 AI 出九宫格设计（任意世界）：
```
# 多智能体：3 候选 → 评审 → 连通校验，产出 design.json
Workflow({ name: "grid-world-design", args: { prompt: "你的世界一句话", n: 3 } })
# 把返回的 JSON 存成 design.json
```
（离线/无网时也可手写 `design.json`，或复用 `prompts/grid-design.md` 喂任意 LLM。）

2) 出结构草图 + 碰撞 + 切块 + 连通性报告：
```
cd generators/map
node src/grid-world-cli.mjs <design.json> <outDir> [tilePx]
```

## design.json 形状
```json
{ "worldName":"…", "paletteHint":"画风一句话",
  "cells":[ { "row":0,"col":0,"area":"…","kind":"…","summary":"…","connects":["E","S"] }, … ] }
```
`kind` ∈ courtyard_building / water_feature / bamboo_grove / flower_garden / rockery_hill / plaza_pavilion / orchard / path_garden。

## 内容层（Phase 11 / WX-GEN-REQ-007/008，见 `src/grid-content.mjs`、`spec/011`）

为解决「地图太空」，在第 2 步之上加**内容预算 + 确定性富集布局**：
- `CONTENT_BUDGETS[kind]`：每格离散可摆物（建筑/亭榭/摊位/装饰）数量区间；LLM 仍只选 `kind`，**代码按预算确定性填充**。
- `planCellContent(cell)`（纯）：确定性挑类型/数量/坐标，**避开传送走廊**（各连通边中点→格心主路带）。
- `buildGridLayout` 渲染顺序：**① kind 铺底 → ② 摆离散内容 → ③ 最后刻主路**（路面权威覆盖，穿行不被堵）。
- 新增 tile：`STALL`(9, 可走) / `PROP`(10, 阻挡)。
- `validateContentDensity(layout)`（纯）：量化「不太空」——覆盖率 / 子区填充(4×4) / 格内可走连通(传送口可达)。

## 可玩 bundle 桥（Phase 11 / WX-MAP-REQ-014，见 `src/grid-world-bundle.mjs`）

把九宫格直接变成**可进 WorldX 游玩的多图世界**（分块 + 传送门）：
```
node -e "import('./generators/map/src/grid-world-bundle.mjs').then(m=>m.writeGridWorld(require('./design.json'),'out'))"
```
- `buildGridMapDesign(design)`（纯）：每格→一张独立小地图（本格 64×64 碰撞 + 同源背景）；`connects` 的每条**双向**邻接 →
  `mapGraph` 一对方向相反的有向边；传送口落各边可走中点。
- `writeGridWorld(design, outDir)`：写与 `multi-map-runner.writeMultiMapWorld` **同形**的 bundle（`map/<id>/*` + `config/world.json`）。

## 不变量（`test/grid-world.test.ts` + `test/grid-content.test.ts` + `test/grid-world-bundle.test.ts` 守护）
- 同 `design` → `buildGridLayout` / `buildGridMapDesign` 逐字节一致（无挂钟/随机）。
- 碰撞从网格类型确定性导出（墙/水/树/石/装饰阻挡；草/路/桥/地板/花圃/摊位可走）。
- 传送口图（相邻且双方互相声明）全连通 ⇔ "每格都去得了"；mapGraph 双向边成对、单向声明不成边。
- 每格内容达预算、无空地、子区填充≥10/16、格心可走到达所有连通边中点（所见即所走）。

## 富集像素管线（Phase 12 / 结构优先、像素风、内容丰富、无缝、可玩）

把九宫格从「色块 + 小方块建筑」升级为「大建筑 + 切顶内饰 + 摊位/地标 + 像素风 + FrameRonin 无缝」。
**默认像素风**（`GRID_WORLD_RENDER_STYLE=pixel`，env `painterly` 切回工笔）。所有结构仍由 blueprint 确定性导出，图片只是皮。

### 富集内容层（`src/grid-rich.mjs`，WX-GEN-REQ-009/010）
- `CONTENT_BUDGETS_V2`（12 功能 kind：market/commercial/residential/courtyard/village/workshop/palace/temple/port/farm/garden/wilderness）+ `KIND_ALIAS`（旧 8 kind 映射）。
- `normalizeTileContent`：旧/富 design 都规范化；缺失结构按预算【确定性】补齐；built-up 保底 ≥1 大建筑 + ≥1 可见内饰。`completeMissingContentDeterministically` 让空设计也产满图。
- **建筑硬下限 12×10**（large 20–26 宽，绝不退化成图标）。新 tile 11–20：家具(`COUNTER/BED/FORGE/ANVIL/SHELF/TABLE/FURNITURE_SOLID/FURNITURE_SOFT`)、`LANDMARK`、`ANCHOR`。
- `INTERIOR_PRESETS`×12（house_basic/inn_lobby/blacksmith/shop_general/…）→ `placeInterior` 把家具摆进切顶建筑（墙框+门+室内地板+沿墙家具+留通行）。blacksmith=炉+砧+架，民居=床+桌。
- `buildTileContentLayout`：14 步确定性布局（预留传送走廊→地标→大/小建筑→朝路开门+门前留空→内饰家具→摊位(不堵主路)→道具→装饰→互动锚点），含**有界回退链**（缩建筑/丢装饰/减摊位，绝不死循环）。
- `scoreTilePlayability` / `scoreWorldPlayability`：结构覆盖率 / 4×4 兴趣格 / 入口·互动·传送口可达 / 硬门（EMPTY_GRASS、BUILDING_TOO_SMALL、COMMERCIAL_NO_STALLS、WORKSHOP_NO_EQUIPMENT、RESIDENTIAL_NO_LIFE…）。
- `buildGridLayout(design,{rich:true,seed})` 走富集路；**不带 rich 的旧路逐字节不变**（守既有测试）。

### 角色尺度（Scale Bible，解决"建筑像空盒/角色渺小"P0）
- `SCALE`：**角色为基本单位**（脚底~1 格、可走身躯~4×5 格）；门=`DOOR_WIDTH`(2 格≈角色宽)、活动区≥`ACTIVITY_MIN`(4×4)、`FURNITURE_FOOTPRINTS` 多格家具(床2×3/桌2×2/柜台3×1/炉2×2/砧1×1…)。
- **建筑尺寸由内容反推** `buildingSizeForPreset`：墙环 + 家具占地 + 一块保证的中央活动区 + 通道 → 小宅紧凑 ~9×8 满、客栈/庙因家具多而更大；不再是 20–26 的巨型空盒。
- `placeInterior` 多格家具贴墙摆 + 居中活动区 + 门→活动区走廊 + 每件必备家具有可走"站位"，校验活动区从门可达；`validateEntrance` 门宽+可达不成立 → 不进上皮。
- 图像侧（次要、env 门控）：出皮提示词强调"角色为基准、家具够一人用不占满房、房间紧凑可走、非巨盒"；样板含"角色:门:床"尺寸校准小样；`reviewGridTileScale` VLM 软门（GIANT_BOX/OVERSIZED_FURNITURE/CHARACTER_TOO_SMALL…，无 key 降级通过）。

### FrameRonin 无缝（`src/seam-core.mjs` 纯几何 + `src/overlap-template.mjs` sharp，WX-MAP-REQ-015）
- `gridSeamGenerationOrder(n)`：中心向外 BFS（3×3：中心→上右下左→四角，角块含两邻）。
- `buildOverlapTemplate`：把已完成邻块的重叠像素画到透明画布 + 二值保护 mask（重叠 15%，env `WX_SEAM_OVERLAP` 调 10–25%）。
- `restoreProtectedPixels`/`restoreProtectedRaw`：生成后**代码层逐字节恢复**受保护(邻块)像素 → 接缝硬保证（不依赖模型自觉）。
- 2×2 旧路（`seam-conditioning.mjs`）零改动；这些是共享可测纯模块（`test/overlap-template.test.ts` + `test/protected-pixels.test.ts`）。

### 像素出皮（`src/grid-style.mjs` + `prompts/grid-world-skin.md`，env 门控）
- `grid-world-skin.mjs`：富集草图逐块 img2img（像素样板 + 结构草图多图参考）。
- `grid-world-seamless-skin.mjs`：BFS + 重叠模板 + 像素恢复的无缝版（env 门控、不进 CI、可降级、不泄漏 key）。

### 一体化 CLI
```
npm run map:grid-world -- --prompt "北宋汴京…御街市集、铁匠工坊、码头、园林" --seed 271828 --style pixel --output output/bianjing-grid
# 模式：--design <file> | --design-only | --layout-only | --sketch-only | --bundle | --skin | --seamless | --real-image-gen
```
离线默认产 design/layout/sketch(visual+semantic+layout.json)/可玩 bundle；真实出图需 `--real-image-gen` + `IMAGE_GEN_*`（env 门控、可降级）。

### 富集不变量（`test/grid-world-content.test.ts` + `test/grid-world-layout.test.ts` + `test/grid-style.test.ts` 守护）
- 同 design+seed → 富集 `buildGridLayout`/`buildTileContentLayout` 逐字节一致；设计中的建筑全部进入布局；建筑 ≥12×10；built-up ≥1 大建筑 + ≥1 可见内饰；blacksmith 含炉+砧；摊位不堵主路；入口/互动/传送口全可达；空地/无设备/无生活物件被评分硬门拦截；回退有界。
