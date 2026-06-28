# Generated UI assets — audit (worldx-wood)

Phase: **AI 生成资产整理与裁切**（仅审计 / 裁切 / 命名 / Manifest / 预览 / 质量判断，不接入任何业务 UI）。

- 输入：`client/public/assets/ui/worldx-wood/source/01..07-*.png`（七张 AI Master 原图，**未修改**）
- 工具：Python 3.11 + Pillow 12.1.1 + numpy 2.4.3 + scipy 1.17.1（环境已有，未新增重依赖）
- 脚本：`scripts/ui-assets/`（`inspect-assets.py` → `build-regions.py` → `crop-assets.py` → `build-contact-sheet.py` → `build-manifest.py`）

## ⚠️ 全局关键发现：七张原图都不是真透明

所有七张原图 **`mode=RGB`，无 Alpha 通道**。它们"看起来透明"的灰白方格其实是 **被画进像素的棋盘格**
（两种格色实测 ≈ `(254,254,254)` 与 `(237,237,236)`）。因此：

- 不能用"扣单一背景色"处理；
- 直接当 sprite sheet 或 CSS background 使用会带出棋盘格脏背景（本阶段已禁止此用法）；
- 已实现专用抠图器 `keying.py`：**去饱和(max-min≤26) 且 够亮(max≥140)** 判定为棋盘候选 → 移除"与边缘相连的外背景"
  以及"内部足够大且具双色棋盘纹理的窗口"（如对话框立绘槽）→ 其余（暖色羊皮纸、深色墨线描边、木框阴影、抗锯齿边缘）保留为不透明。

抠图质量已用程序化扫描验证：155 个裁切件中，仅 5 件出现 >4% 的"去饱和亮像素"，且均为**真实灰色内容**
（钢制刀剑 `icon-attack`、工具 `icon-tools`、光环人物 `icon-god-mode`、玉佩 `icon-pendant`、置灰禁用行 `goods-row-disabled`），
非残留棋盘格（残留棋盘格会呈 ≥40% 网格状）。对话框立绘窗实测 `(0,0,0,0)` 完全透明，木框保持不透明。

## 审计总表

| 原图 | 尺寸 | Alpha | 预计组件数 | 可自动裁切 | 风格一致性 | 主要问题 | 处理方式 |
| -- | -: | -- | -: | -- | -- | -- | -- |
| 01-panels.png | 1254×1254 | 无（假棋盘） | 14 | 是（连通域准确） | 高（统一木框+羊皮纸） | 面板尺寸是连续梯度，与"small/medium/large×h/v"非严格一一对应 | 抠棋盘→14 件，多数 9-slice |
| 02-buttons.png | 1254×1254 | 无（假棋盘） | 37 | 是 | 高（同框三色族） | 不是字面 primary/secondary/danger 按钮，而是**绿/米/红色族 plaque×4 态**；底部小方块是**空键帽**（无 +/−/箭头字形） | 色族映射为 primary/secondary/danger；空键帽标 needs-edit |
| 03-hud.png | 1254×1254 | 无（假棋盘） | 12 | 是 | 高 | 含 3 条等高血条/耐力/进度轨（需 CSS 填充层） | 12 件；三条轨 usable-with-css |
| 04-dialogue.png | 1254×1254 | 无（假棋盘） | 19 | 是 | 高 | 含**内部立绘窗**（棋盘窗）需扣成透明；含气泡尾、选择角标、向下箭头帧等不可拉伸件 | 内部窗已扣透明；装饰件 fixed-size |
| 05-shop.png | 1254×1254 | 无（假棋盘） | 23 | 是 | 高（米/绿/黄/灰货架族） | 商铺大框内有多分区；声望"中性"实为一条素 bar，缺声望徽记 | 23 件；reputation-neutral 标 needs-edit |
| 06-quests.png | 1254×1254 | 无（假棋盘） | 18 | 是 | 高（含云纹中式风） | 任务图标（结/勾/袋/礼盒/地点针）混在框件中 | 框件 9-slice；图标 fixed-size |
| 07-icons.png | 1254×1254 | 无（假棋盘） | 32 | 是（规则 8×4 网格） | 很高 | 部分图标由不相连子块组成（双脚、气泡尾、光环），自动检测过分裂 36 块 | 按 8×4 网格按格合并回 32 个，统一 165×165 方画布 |

裁切总数：**155 件**（panels 14 / buttons 37 / hud 12 / dialogue 19 / shop 23 / quests 18 / icons 32）。

## 各组件清单（裁切件 → 命名）

命名权威见 `scripts/ui-assets/asset-regions.json`；质量与 9-slice 见 `manifests/asset-manifest.json`。

### panels（14）
`panel-small-horizontal/vertical`、`panel-medium-horizontal/vertical`、`panel-large-horizontal/vertical`、
`panel-dialogue-wide`、`panel-event-drawer`、`title-plaque-long/short`、`divider-horizontal/vertical`、
`toast-frame`、`badge-frame`。
> 说明：原图面板是尺寸连续梯度，small/medium/large 为就近归类，非精确语义。

### buttons（37）
- 色族×4 态：`button-primary-{normal,hover,pressed,disabled}`（绿）、`button-secondary-*`（米）、`button-danger-*`（红）。
- `button-icon-{normal,hover,pressed,disabled}`（深木方框）。
- `tab-{inactive,hover,active,disabled}`（长 banner）。
- `plaque-tabbed-{normal,hover,pressed,disabled}`（带顶钮长牌）。
- 空键帽：`keycap-{empty,hover,pressed}`、`button-plus-{normal,pressed}`、`button-minus-{normal,pressed}`、
  `button-arrow-left/right-{normal,pressed}` —— **均为无字形空方框**，+/−/箭头按用途命名，需后补字形（needs-edit）。
- `notification-badge`（圆牌）、`button-close-normal`（圆按钮）。

### hud（12）
`world-status-frame`、`controlled-character-frame`、`quest-tracker-frame`、`portrait-frame-round`、
`world-thumbnail-frame`、`hp-track`、`stamina-track`、`progress-track`（三轨需 CSS 填充层）、
`coin-value-frame`、`tutorial-hint-frame`、`quest-entry-button`、`event-tab-frame`。

### dialogue（19）
`character-anchor-frame`、`character-name-tag`、`dialogue-speech-bubble`、`dialogue-frame`（内含透明立绘窗）、
`dialogue-portrait-frame`、`dialogue-name-plaque`、`quest-offer-frame`、
`dialogue-option-{normal,hover,selected,disabled}`、`dialogue-continue-{01,02,03}`、
`character-selection-ring`、`character-selection-corner-{tl,bl,tr,br}`。

### shop（23）
`shop-window-frame`、`item-details-frame`、`goods-row-{normal,hover,selected,disabled}`、
`item-slot-{empty,normal,hover,selected,disabled}`、`inventory-capacity-frame`、`shop-section-title`、
`goods-divider`、`price-tag-frame`、`quantity-stepper-frame`、
`reputation-{friendly,neutral,wary,coin}-frame`、`scrollbar-track`、`scrollbar-thumb-{normal,hover}`。

### quests（18）
`quest-journal-frame`、`quest-row-{normal,hover,selected,completed}`、`quest-section-{inactive,active}`、
`quest-objective-row`、`quest-reward-frame`、`quest-track-button`、`quest-complete-toast`、
`icon-quest-{active,complete,talk,collect,deliver}`、`icon-map-location`、`icon-track-pin`。

### icons（32，8×4 网格）
行1 `icon-{menu,pause,play,speed,world-map,character,inventory,scroll}`
行2 `icon-{book,dialogue,swap-character,attack,heart,stamina,coin,location}`
行3 `icon-{footprints,pendant,spellbook,settings,language,timeline,god-mode,tools}`
行4 `icon-{warning-sign,warning,success,error,info,emote-happy,emote-neutral,emote-angry}`
> 图标语义为按外观最佳命名；少数与设计稿建议名为别名关系（见下"缺失/别名"）。

## 缺失 / 别名（不伪造空文件，仅记录）

源图未提供以下设计稿建议件（见 `asset-manifest.json` 的 `missing[]`）：

- `scrollbar-thumb-dragging` —— 仅有 normal/hover 两种把手色。
- `button-plus/minus/arrow` 的**字形** —— 源小方块是空键帽，需叠加字形或重绘。
- `icon-follow`（由 `icon-footprints`/`icon-swap-character` 覆盖）、`icon-memory`（`icon-pendant`/`icon-book` 近似）、
  `icon-shop`、`icon-events`、`icon-debug`（`icon-tools` 近似）、`icon-close`（用 `button-close-normal`）、
  `icon-reputation-{friendly,neutral,wary}`（声望由 shop 框件而非图标表达）。

## 处理方式分类（依据见 manifest）

- **9-slice 可用**：矩形木框（panels 多数、buttons 框态、hud/shop/quests 大框、对话框、行/格状态）。共 **94 件**。
  插槽厚度由"中心多扫描线向内测木框→羊皮纸/透明过渡"自动测得（顶部有挂钮的框顶插槽更厚，正确避免拉伸挂钮）。
- **固定尺寸 / 不可 9-slice**：图标、针、气泡（带尾）、圆框/圆环、向下箭头帧、选择角标、细分隔线、声望/价签异形件。
- **需 CSS 配合**：`hp/stamina/progress-track`（框做底，填充条另叠）。
- **需轻度编辑**：空键帽（补 +/−/箭头字形）、`reputation-neutral-frame`（补声望徽记）。
- **建议重新生成**：本批无（抠图后均可用）；若后续需要 `scrollbar-thumb-dragging` 等缺失态，建议补生成。

## 验证（本阶段）

- 七张 source 原图字节未变（大小/MD5 与初始一致）。
- 155 个 generated 文件均可单独打开、保持透明背景；状态组画布尺寸组内一致（程序校验全 OK）。
- 对话框内部立绘窗已扣为真透明（实测 `(0,0,0,0)`），木框/阴影/抗锯齿保留。
- Manifest 路径均真实存在；contact sheet 含全部 155 件。
- 脚本可重复运行、结果确定（无挂钟/随机）。
- `client typecheck`（`tsc --noEmit`）退出 0；`client build` 退出 0；`root test` 57/57 通过。未改任何业务 TS。
