# WorldX React HUD 重设计 · Phase 1 状态报告

**设计系统 + 基础组件 + UI Preview。** 本阶段只建立可复用的展示层设计系统，
**未替换任何现有业务 UI，未改动游戏行为、Phaser、服务端或 API。**

## 运行环境

| 项 | 值 |
| -- | -- |
| Git commit | `f5f911f`（分支 `phase-1-free-movement`） |
| Node | v24.14.1 |
| 关键依赖 | React 19.1、react-i18next 17、Vite 6、Vitest 4.1.9（新增 jsdom + @testing-library 测试栈，client devDeps） |

> 说明：任务清单中要求先读取的 7 份 Phase 0 文档（`current-ui-audit.md` 等）**在仓库中不存在**
> （`docs/ui-redesign/` 仅有上一阶段的 `generated-assets-*.md`）。已改为直接审阅现有客户端源码
> （`client/src/ui/App.tsx`、`panels/*`、`i18n/*`、`main.tsx`）建立约束认知，结论见下文，并据此完成本阶段。

## 1. 新增文件

**主题层 `client/src/ui/theme/`**
- `worldx-wood-types.ts` —— `AssetQuality / NineSliceInsets / UiAssetDescriptor / MissingAssetDescriptor`。
- `worldx-wood-assets.ts` —— **自动生成**的静态资产映射（155 资产 + 13 missing + 质量计数），由
  `scripts/ui-assets/gen-asset-map.py` 从 `asset-manifest.json` 产出（确定性、可审查、不在运行时读 JSON）。
- `asset-utils.ts` —— `getUiAsset / isNineSliceAsset / isFixedSizeAsset / isNeedsEditAsset / resolveAssetPath / warnMissingAssetOnce`（dev 仅告警一次，prod 静默）。
- `icon-semantic-map.ts` —— 语义图标表（`exact` / `alias` + category），业务只引用语义名。

**样式层 `client/src/ui/styles/`**
- `tokens.css`（颜色/间距/字体/边框/阴影/层级/动画 全套 token + `prefers-reduced-motion`）、
  `reset.css`（**作用域限定 `.wx-root`，不碰全局画布**）、`animations.css`、`utilities.css`、`responsive.css`、`index.css`（barrel）。

**组件层 `client/src/ui/components/primitives/`（25 组件 + 各自 CSS + barrel `index.ts`）**
- `NineSliceFrame`、`UiIcon`、`PixelPanel`、`PixelButton`、`PixelIconButton`、`PixelBadge`、`StatBar`、`ProgressBar`、
  `ItemSlot`、`PortraitFrame`、`QuantityStepper`、`KeyboardHint`、`Divider`、`SectionTitle`、`EmptyState`/`LoadingState`/`ErrorState`（`states.tsx`）、
  `ScrollArea`、`PixelTooltip`、`PixelTabs`、`PixelModal`、`PixelDrawer`、`ConfirmDialog`、`Toast`/`ToastViewport`、`overlay-utils.ts`（focus trap / Esc / scroll-lock / return-focus / 复用 portal 节点）。

**页面 `client/src/ui/pages/`**
- `UiPreviewPage.tsx` + `UiPreviewPage.css`（14 个预览区 + 背景/宽度切换）。

**测试 `client/`**
- `vitest.config.ts`（jsdom）、`tsconfig.test.json`、`test/setup.ts`、`test/jest-dom.d.ts`、
  `src/ui/components/primitives/__tests__/*.test.tsx`（12 文件）、`src/ui/pages/__tests__/UiPreviewPage.test.tsx`（冒烟）。

**脚本/证据**
- `scripts/ui-assets/gen-asset-map.py`（资产映射生成器）。
- `docs/ui-redesign/phase-1-evidence/*.png`（headless Chromium 实拍预览）。

## 2. 修改文件（均为附加/夹具，不触碰业务逻辑）

| 文件 | 改动 | 是否触碰红线 |
| -- | -- | -- |
| `client/src/main.tsx` | 仅加 dev 守卫分支：`import.meta.env.DEV && location.pathname==="/ui-preview"` 时挂载预览页并**跳过 Phaser**；否则原 `bootGame()` 原样执行 | 否（正常游戏路径不变；prod 构建该分支被 DCE 完全剔除） |
| `client/src/i18n/en.json` / `zh.json` | 新增 `ui.common.*` / `ui.preview.*` 键（中英齐全） | 否（既有键未改） |
| `client/vite.config.ts` | `/assets` 代理增加 `bypass`：仅 `/assets/ui/**` 由 Vite public 本地服务，其余 `/assets/<world>/**` 仍代理后端 | 否（dev 专用；不改后端、不改世界资产路由；prod 不受影响） |
| `client/tsconfig.json` | `exclude` 测试文件，使生产 `tsc` 不编译测试 | 否 |
| `client/package.json` / `package-lock.json` | 新增测试栈 devDeps + `test`/`typecheck` 脚本 | 否（未装 Zustand/ESLint） |

未修改：`scenes/**`、`systems/**`、`server/**`、`api-client.ts` 契约、EventBus、`window.__WX_*__`、
`AppContent` 业务状态/显示、`TopBar/SidePanel/DialoguePanel/ControlHud/...` 等业务组件、游戏快捷键。

## 3. 资产映射结构

- 单一真值 = `asset-manifest.json` → 生成器 → `worldx-wood-assets.ts`（按 manifest 键 `<group>.<camelName>` 分 7 组）。
- 每个 `UiAssetDescriptor` 携带 `key/path/width/height/quality/nineSlice/stateGroup?/reason?`。
- `worldxWoodMissing[]` 显式记录 13 个缺失/别名项，**不作为真实路径导出**，不伪造文件。
- 组件**禁止**手写 `"/assets/..."`，统一经 `worldxWoodAssets.*` / `getUiAsset()`。
- missing 访问经 `warnMissingAssetOnce`（dev 一次，prod 静默）。

## 4. NineSliceFrame 实现方式

- `asset.nineSlice` 非空 → CSS `border-image`，通过 CSS 变量传参：
  `--wx-ns-src`（url）、`--wx-ns-slice`（`top right bottom left fill`）、`--wx-ns-bw`（各边 px 边宽）；
  `border-image-repeat: stretch`，**四角永不拉伸**，中央承载 `children`。
- slice 值**只来自 manifest**，组件不猜测；`style` 经 `useMemo` 缓存，不每帧新建对象。
- `fixed-size-only` 资产 → 拒绝九宫格，dev 告警，改用 CSS fallback 面板。
- 隐藏探针 `<img onError>` → 加载失败自动切 CSS fallback，**内容始终可读**。
- `needs-edit` 资产可预览，dev 加 `data-debug="needs-edit"` 描边标记。
- 已用 headless Chromium 实拍验证原始/横拉/纵拉/极端四种尺寸：**木框四角与装饰不变形**（见证据图）。

## 5. 实际使用的 approved 资产

- **面板/框架**：`panels.panel{Small,Medium,Large}{Horizontal,Vertical}`、`titlePlaqueLong`、`toastFrame`；
  `dialogue.dialogueFrame`、`shop.shopWindowFrame`、`quests.questJournalFrame`（NineSliceFrame / PixelPanel / 预览九宫格区）。
- **物品格**：`shop.itemSlot{Empty,Normal,Selected,Disabled}`（ItemSlot 状态）。
- **圆形头像框**：`hud.portraitFrameRound`（PortraitFrame 装饰环，固定尺寸叠加）。
- **图标**：`icons.*`（32 个，UiIcon 全量，经语义表）+ `quests.iconQuest*`/`iconMapLocation`/`iconTrackPin`。
- 全部 111 个 approved 可在 `/ui-preview` 的「资产健康度 / 九宫格 / 图标」区查看。

## 6. usable-with-css 的处理

- `hud.hpTrack / staminaTrack / progressTrack`（3 个）标注为 usable-with-css。
- `StatBar`/`ProgressBar` 的**填充用 CSS `width` 百分比**（不生成多张图），轨道用 token 化的内阴影木槽；
  这 3 个轨道资产保留在映射中供后续作底图叠加，本阶段未强依赖（CSS 实现更稳、对比度可控）。

## 7. fixed-size-only 的处理（29 个）

- 在映射中保留 `quality:"fixed-size-only"` + `nineSlice:null` + `reason`。
- `NineSliceFrame` 对其**拒绝拉伸**（dev 告警），`isFixedSizeAsset()` 可供组件判定。
- 预览页对每个九宫格样例显式标注 `9-slice` / `fixed-size` 徽标。

## 8. needs-edit 未使用清单（12 个，本阶段不用于关键交互）

`buttons.button{Plus,Minus}{Normal,Pressed}`、`buttons.buttonArrow{Left,Right}{Normal,Pressed}`、
`buttons.keycap{Empty,Hover,Pressed}`、`shop.reputationNeutralFrame`。
- 这些是**无字形空键帽 / 缺徽记的素板**。`QuantityStepper` 的 +/−、`KeyboardHint` 的键名**全部由 React 文本/DOM 渲染**，
  不依赖这些缺字形资产。`KeyboardHint` 仅借用 `keycapEmpty` 作底板（needs-edit 但 9-slice 可用），键名是 DOM 文本。

## 9. alias 图标映射（低置信度，预览中加「别名/待确认」标记）

| 语义名 | 实际资产 | 说明 |
| -- | -- | -- |
| `follow` | `icons.iconFootprints` | 脚印代指跟随/追踪 |
| `memory` | `icons.iconPendant` | 玉佩代指记忆 |
| `debug` | `icons.iconTools` | 工具代指调试 |
| `reputationFriendly/Neutral/Wary` | `icons.iconEmote{Happy,Neutral,Angry}` | 源图无声望专属图标，用表情代替 |

业务层只写 `<UiIcon name="follow" />`，绝不直引 `icon-footprints.png`。

## 10. CSS fallback

- 每个组件均有不依赖 JS 的 CSS 兜底：`NineSliceFrame` 三种 fallback（paper/wood/dark）；
  `UiIcon` 图失败显示稳定木框占位（非破图）；`PortraitFrame` 无头像显 fallback 图标；
  `PixelButton`/`StatBar`/`Toast` 等纯 token 化 CSS，本就不依赖图片。
- 已实测：图片 404 时（去 bypass 前）整页仍可读可操作（验收 #10）。

## 11. UI Preview 地址

- **dev**：`npm run dev` → `http://localhost:3200/ui-preview`（或本次验证用的 `--port 3210`）。
- 仅 dev 入口；**production 构建中整段被 DCE 剔除**（构建产物 grep `wx-prev-section` = 0，主 bundle 仅 +3KB）。
- 14 个区：资产健康度 / 九宫格 / 按钮 / 图标 / 状态条 / 物品格 / 标签页 / 弹窗·抽屉 / 通知 / 键位 / 静态 HUD / 对话 / 商店 / 任务日志；
  顶栏含 背景切换（bright-map/dark/white/checkerboard/parchment）+ 宽度切换（1920/1440/1280/1024/768）+ 语言切换。

## 12. 中英文验证

- 全部固定文案走 `ui.*` i18n（中英齐全）；动态内容（人物名/任务名/物品名）按约定**不翻译**。
- 预览页含长中文/长英文按钮与超长标签页名用例；`PixelButton` 标签省略号、`PixelTabs` 标签 `max-width+ellipsis` 防溢出。
- 顶栏语言切换实测中英即时切换无溢出。

## 13. 多宽度预览结果

| 宽度 | 结果 |
| -- | -- |
| 1920 / 1440 / 1280 | 多列网格充分展开，木框/对比度清晰（证据图 `preview-nineslice-1280.png`） |
| 1024 | 网格自适应减列，无溢出 |
| 768 | `auto-fit minmax` 网格降为单/双列，顶栏换行，**无水平溢出、无中文裁切**（证据图 `preview-narrow-768.png`） |

> `.wx-prev-frame` 用 `width:<选值>; max-width:100%`，模拟固定宽度且永不超出视口。

## 14. 测试结果

| 检查 | 命令 | 结果 |
| -- | -- | -- |
| client typecheck | `cd client && npx tsc --noEmit` | ✅ exit 0 |
| client test typecheck | `cd client && npx tsc -p tsconfig.test.json` | ✅ exit 0（jest-dom matcher 类型已接入） |
| client build | `cd client && npm run build` | ✅ exit 0（仅既有 chunk-size 警告） |
| client 组件测试 | `cd client && npx vitest run` | ✅ **13 文件 / 42 测试通过**（jsdom，独立 config，不影响 root） |
| root 测试 | `npm test`（root `vitest run`） | ✅ **12 文件 / 57 测试通过**（未受影响） |
| 可访问性 | dev server `/ui-preview` | ✅ HTTP 200，headless Chromium 实拍渲染正常 |

覆盖的组件测试：NineSliceFrame（sliceable/fixed-size 拒拉伸/missing fallback/children 可见）、UiIcon（语义映射/decorative aria-hidden/label/alias 标记）、
PixelButton（点击/disabled/loading 不重复/type/键盘激活/aria-label）、PixelModal（开/Esc/focus trap/还焦/遮罩配置）、PixelDrawer（Esc/方向/focus trap）、
PixelTabs（方向键/禁用跳过/aria-selected）、StatBar（正常/`<0`/`>max`/`max=0`/loading）、ProgressBar（边界）、QuantityStepper（min/max/加减事件）、
ItemSlot（selected/disabled/quantity/aria-label）、Toast（自动关闭/手动关闭/重复合并 ×2）、KeyboardHint（F/Esc/组合键）、UiPreviewPage（整页挂载冒烟）。

## 15. lint 说明

**lint unavailable：项目当前无 ESLint 配置与 lint script。** 按约束未擅自引入 ESLint，也未伪造 lint 结果（既不计为通过也不计为失败）。

## 16. Phase 2 可用组件

设计系统 25 个 primitive 均可用于下一阶段常驻 HUD（全部展示层、零 gameplay/EventBus/`window.__WX*__`/权威状态耦合）：
- 容器：`NineSliceFrame`、`PixelPanel`、`PixelModal`、`PixelDrawer`、`PixelTabs`、`ScrollArea`、`SectionTitle`、`Divider`。
- 控件：`PixelButton`、`PixelIconButton`、`QuantityStepper`、`ItemSlot`、`PixelTooltip`、`ConfirmDialog`。
- 展示：`UiIcon`、`PixelBadge`、`StatBar`、`ProgressBar`、`PortraitFrame`、`KeyboardHint`、`EmptyState/LoadingState/ErrorState`、`Toast/ToastViewport`。
- 预览页已给出 WorldStatusCard / ControlledCharacterHud / QuestTracker / Dialogue / Shop / QuestJournal 的**静态组合草稿**，可作 Phase 2 装配蓝本。

## 17. Phase 2 前需人工确认事项

1. **图标语义 alias**：`follow/memory/debug` 与 `reputationFriendly/Neutral/Wary`（用表情代替）是否接受；如否需补生成专属图标。
2. **按钮美术策略**：当前 `PixelButton` 为纯 CSS 木纹主题（保证文字对比度与四态可靠）；是否要改为以 02-buttons 木牌底板做 9-slice 背景 + DOM 文字。
3. **needs-edit 键帽字形**：`button-plus/minus/arrow` 空键帽是否在 Phase 2 由 CSS/SVG 叠字形，或重生成带字形资产。
4. **声望表达**：Phase 2 用 `shop.reputation*Frame` 木牌 + 文本，还是补声望头像图标。
5. **生产环境 `/assets/ui` 服务**：本阶段预览仅 dev；Phase 2 将 HUD 接入正式游戏时，需确认生产部署下 `client/public/assets/ui/worldx-wood/**` 的对外服务路径（与后端世界资产 `/assets/<world>` 不冲突）。
6. **track 资产**：`hp/stamina/progressTrack` 是否要替换当前 CSS 轨道为木槽底图叠加。

---

**本阶段在此停止：未替换现有 HUD，未进入 Phase 2。**
