# Generated UI assets — phase status (worldx-wood)

> 阶段：**AI 生成资产整理与裁切**。仅审计 / 裁切 / 命名 / Manifest / 预览 / 质量判断。
> **未创建任何业务 UI 组件，未修改任何页面 / 场景 / 系统 / 服务端 / API / 原图。**

## 运行环境

| 项 | 值 |
| -- | -- |
| Git commit | `f5f911ffc9fdb7fb32f8ca862e384bb41bfd07c7` |
| 分支 | `phase-1-free-movement` |
| 工作目录 | `C:\Users\yiyin\Desktop\openworld\WorldX` |
| UTC | 2026-06-27T14:09:42Z |
| Node | v24.14.1 |
| Python | 3.11.9（Pillow 12.1.1 / numpy 2.4.3 / scipy 1.17.1） |

## 七组原图状态

全部 `1254×1254`、`mode=RGB`、**无 Alpha**、背景为**画入像素的假棋盘格**（已专用抠图器恢复真透明）。

| 原图 | 组件数 | 主要内容 | 风格一致性 |
| -- | -: | -- | -- |
| 01-panels | 14 | 木框+羊皮纸面板（尺寸梯度）、牌匾、分隔线 | 高 |
| 02-buttons | 37 | 三色族 plaque×4 态、图标方框、tab、键帽 | 高 |
| 03-hud | 12 | 状态条、立绘框、血/耐/进度轨 | 高 |
| 04-dialogue | 19 | 对话大框（含立绘窗）、名牌、选项态、箭头帧、选择角标 | 高 |
| 05-shop | 23 | 商铺大框、货架态、物品格态、声望牌、滚动条 | 高 |
| 06-quests | 18 | 任务日志大框、任务行/分区态、任务图标 | 高（中式云纹） |
| 07-icons | 32 | 通用图标 8×4 网格 | 很高 |

## 裁切结果数量与质量

| 组 | 裁切数 | approved | usable-with-css | fixed-size-only | needs-edit | regenerate | 9-slice 可用 |
| -- | -: | -: | -: | -: | -: | -: | -: |
| panels | 14 | 11 | 0 | 3 | 0 | 0 | 11 |
| buttons | 37 | 24 | 0 | 2 | 11 | 0 | 35 |
| hud | 12 | 8 | 3 | 1 | 0 | 0 | 11 |
| dialogue | 19 | 10 | 0 | 9 | 0 | 0 | 10 |
| shop | 23 | 16 | 0 | 6 | 1 | 0 | 17 |
| quests | 18 | 10 | 0 | 8 | 0 | 0 | 10 |
| icons | 32 | 32 | 0 | 0 | 0 | 0 | 0 |
| **合计** | **155** | **111** | **3** | **29** | **12** | **0** | **94** |

- **missing / 别名**：13 项（见 `asset-manifest.json` 的 `missing[]` 与审计文档）。无伪造空文件。

## 9-slice 可用资产（94 件）

矩形木框类均测得插槽：panels 多数、buttons 框态（primary/secondary/danger/icon/tab/plaque/键帽外框）、
hud 大框与三轨、dialogue 大框与选项行、shop 大框/货架/物品格/声望框、quests 日志/行/分区/objective/reward/track。
插槽厚度自动测量（中心多扫描线，取中位数），顶部带挂钮的框其顶插槽更厚以避免拉伸装饰，center 为 `stretch`。

## 固定尺寸 / 不可 9-slice（29 件 + 全部 icons 视为定尺图标）

圆框 / 圆环 / 圆按钮（`portrait-frame-round`、`character-selection-ring`、`button-close-normal`、`notification-badge`）、
带尾气泡（`dialogue-speech-bubble`）、向下箭头帧、选择角标、细分隔线、声望/价签异形件、任务与通用图标。

## 主要质量问题

1. **假棋盘背景（全体）**：最关键问题，已用专用抠图器恢复真透明，禁止任何"总图直引/CSS sprite"用法。
2. **按钮语义错位**：02-buttons 是色族×态 plaque，不是字面 primary/secondary/danger 按钮；底部小方块是**无字形空键帽**。
3. **内部立绘窗**：04-dialogue / 部分框含棋盘窗，已扣为真透明（实测 `(0,0,0,0)`）。
4. **图标过分裂**：07-icons 不相连子块（双脚/气泡尾/光环）按 8×4 网格按格合并回 32 个，统一方画布。
5. **声望表达**：声望以 shop 框件而非独立图标表达；`reputation-neutral-frame` 缺徽记，标 needs-edit。

## 下一阶段可直接接入的资产（approved + usable-with-css）

- **面板/框架**：`panel-*`、`title-plaque-*`、`toast-frame`、`badge-frame`（9-slice）。
- **按钮/标签**：`button-{primary,secondary,danger,icon}-*`、`tab-*`、`plaque-tabbed-*`（9-slice 状态机）。
- **HUD**：`world-status-frame`、`controlled-character-frame`、`quest-tracker-frame`、`portrait-frame-round`、
  `world-thumbnail-frame`、`coin-value-frame`、`tutorial-hint-frame`、`event-tab-frame`；
  `hp/stamina/progress-track`（配 CSS 填充条）。
- **对话**：`dialogue-frame`（透明立绘窗）、`dialogue-name-plaque`、`character-name-tag`、`dialogue-option-*`、`quest-offer-frame`。
- **商店**：`shop-window-frame`、`item-details-frame`、`goods-row-*`、`item-slot-*`、`reputation-{friendly,wary,coin}-frame`、`scrollbar-track/thumb`。
- **任务**：`quest-journal-frame`、`quest-row-*`、`quest-section-*`、`quest-objective-row`、`quest-reward-frame`、`quest-track-button`、`icon-quest-*`、`icon-map-location`、`icon-track-pin`。
- **图标**：全部 32 个（定尺 165×165，可直接用或等比缩放）。

> 接入建议：经 `asset-manifest.json` 读取路径与 9-slice，封装 `PixelPanel`/`PixelButton` 等（**下一阶段**），本阶段不实现。

## 测试结果

| 检查 | 结果 |
| -- | -- |
| 七张 source 原图字节未变 | ✅（大小/MD5 与初始一致） |
| 每个 generated 文件可单独打开、透明背景 | ✅（155/155） |
| 状态组画布尺寸组内一致 | ✅（btn/tab/keycap/track/option/slot/row/icon 全 OK） |
| 残留棋盘格扫描 | ✅（仅 5 件 4–8% 去饱和，均真实灰色内容，非棋盘） |
| 对话框内部窗透明 | ✅（实测 `(0,0,0,0)`） |
| Manifest 路径真实存在 / contact sheet 含全部 | ✅ |
| 脚本可重复、结果确定 | ✅（无挂钟/随机） |
| `client typecheck`（`tsc --noEmit`） | ✅ exit 0 |
| `client build`（`tsc && vite build`） | ✅ exit 0（仅既有 chunk-size 警告，非错误） |
| `root test`（`vitest run`） | ✅ 12 文件 / 57 测试通过 |
| lint | 项目无 lint 脚本，未伪造 |

## 产物清单

- 脚本：`scripts/ui-assets/{keying,inspect-assets,build-regions,crop-assets,build-contact-sheet,build-manifest}.py`、`asset-regions.json`、`README.md`
- 裁切件：`client/public/assets/ui/worldx-wood/generated/{panels,buttons,hud,dialogue,shop,quests,icons}/*.png`（155）
- Manifest：`client/public/assets/ui/worldx-wood/manifests/asset-manifest.json`
- 预览：`client/public/assets/ui/worldx-wood/previews/{asset-contact-sheet,preview-*}.png`（1 总图 + 7 分组）
- 中间审计：`scripts/ui-assets/_candidates/*.json`、`*.overlay.png`（编号叠框，供人工复核）

阶段在此停止，**不进入业务 UI 接入**。
