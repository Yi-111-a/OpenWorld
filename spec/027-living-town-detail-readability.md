# spec/027 — 活小镇 人物详情面板可读性修复（深色文字 on 羊皮纸底）

- 状态：approved（规划）→ 实现中
- 关联：`spec/024`（`CharacterDetail.tsx` 由 `CharacterProfileAdapter` 包进 `PixelModal`/`PixelPanel variant="paper"`）、`client/src/ui/styles/tokens.css`（wood-UI 设计 token）、`harness/requirement-traceability.json`
- 前置：Phase 0–16 + 活小镇第一/二/三步已在工作树，门禁 exit 0。
- 范围：**仅 `client/src/ui/panels/CharacterDetail.tsx` + `client/src/ui/components/character/DiaryView.tsx` 的内联样式（局部覆盖），不改全局 token、不改其他深色底组件（如 `SidePanel.tsx` 的旧版 HUD 路径）**。
- 红线沿用：
  - `WX-SEC-REQ-001`——本 spec 纯样式修复，不产生任何权威状态写入。
  - 离线可验证：`npm run verify` 无 key 无外网全绿；组件测试零随机、零挂钟。
  - 不破坏 Phase 0–16 与活小镇第一/二/三步任何既有测试/证据。

## 0. 问题现状（写 spec 前已核实）

`CharacterDetail`（含历史/记忆/日记三个 tab）被两个宿主复用：

| 宿主 | 背景 | 现状 |
|---|---|---|
| `SidePanel.tsx`（旧版 HUD，`redesignedPersistentHud=false` 时） | 深色 `rgba(20,20,40,0.95)` | `CharacterDetail` 内联白/浅灰字色在深色底上清晰可读 |
| `CharacterProfileAdapter.tsx` → `PixelModal` → `PixelPanel variant="paper"`（**新版 HUD，默认启用**，`isRedesignedHudEnabled()` 默认 `true`） | 羊皮纸浅色 `--wx-color-paper-100 #f8f0da` / `--wx-color-paper-200 #efe2c1` | `CharacterDetail` 沿用同一套白/浅灰字色（如 `#fff`、`#ccc`、`#aaa`、`#888`、`#ddd`），在浅色羊皮纸底上对比度不足，几乎无法阅读 |

`PixelPanel`/`NineSliceFrame` 的 CSS fallback（`.wx-frame-fallback--paper`）已经把 `color` 设为 `var(--wx-color-ink-900)`（`#271c12`），但 `CharacterDetail.tsx` 内部几乎所有文字节点都用内联 `style={{ color: "#xxx" }}` 显式覆盖了这个继承值，导致深色 token 从未生效。

**根因**：不是"复用了深色底组件的白字全局 token"，而是 `CharacterDetail`/`DiaryView` 自身把文字色写死为浅色（历史遗留自旧 `SidePanel` 深色底的假设），与新版 `PixelPanel variant="paper"` 浅色底不兼容。

**修法**：不改全局 token、不改 `PixelPanel`/`NineSliceFrame`/`SidePanel`；只在 `CharacterDetail.tsx`/`DiaryView.tsx` 内部把文字色改为深色系（沿用既有 `--wx-color-ink-900`/`--wx-color-ink-700` token 或等效深色十六进制值），且色值选取保证在两种宿主背景（深色 `SidePanel` 与浅色 `paper` 面板）下都不会出现「深字在深底」的新问题——本 spec 验收标准只强制浅色底可读（新版 HUD 默认路径），若旧版 HUD 深底路径显著变差需一并微调（见 §2 兼容性说明）。

## 1. 人物详情面板深色文字（WX-UX-REQ-010）

### WX-UX-REQ-010 人物详情面板（历史/记忆/日记）深色文字，保证羊皮纸底可读
**状态：** approved
**描述：** `CharacterDetail.tsx` 与 `DiaryView.tsx` 内所有正文/标题/次级/时间戳/tab 标签/翻页按钮/说话人名/强调色文字，改为深色系配色（主文 `#3a2f1b`、次级文字 `#6b5b3f`，对话说话人名等强调色在原色基础上加深以保证对比度），仅作用于这两个文件的局部样式（内联 `style` 或局部 `CSSProperties` 常量），不修改 `client/src/ui/styles/tokens.css` 全局 token、不修改 `PixelPanel`/`NineSliceFrame`/`PixelModal` 的 CSS、不修改 `SidePanel.tsx` 自身背景或其他组件。
**验收：**
- WX-UX-AC-010a：`CharacterDetail` 顶部角色名、role/coreMotivation 摘要行、location/emotion/action 状态行的文字颜色均为深色系（十六进制亮度阈值：相对亮度 < 0.35，量化断言见测试）。
- WX-UX-AC-010b：tab 标签（历史/记忆/日记）文字颜色为深色系，选中态与非选中态均满足阈值；翻页按钮（`DiaryView` 的上一日/下一日）文字颜色为深色系，disabled 态可稍浅但仍需满足阈值（disabled 态放宽到 < 0.55，量化于测试）。
- WX-UX-AC-010c：历史 tab 的时间戳、事件类型标签、对话正文、说话人名（原 `#74b9ff` 类强调色）、内心独白，全部改为深色系或加深后的强调色（说话人名保留可辨识的强调色但满足阈值 < 0.35）。
- WX-UX-AC-010d：日记 tab（`DiaryView`）正文文字、当前日期文字、加载/报错占位文字，均为深色系。
- WX-UX-AC-010e：记忆 tab 列表文字（类型标签 + 内容）为深色系。
- WX-UX-AC-010f：组件测试（jsdom + Testing Library）渲染 `CharacterDetail`（mock `apiClient` 各 tab 数据）与 `DiaryView`（注入 `loadDiary`/`loadCurrentDay`），断言关键 DOM 节点的 `style.color`（或计算样式）为深色系十六进制值/在阈值内，覆盖三个 tab 与翻页按钮。
- WX-UX-AC-010g：`npm run verify`（client vitest + 根 vitest）exit 0，不引入新的 flaky/skip。
**测试映射：** WX-UX-TEST-010（`client/src/ui/panels/__tests__/CharacterDetail.readability.test.tsx`、`client/src/ui/components/character/__tests__/DiaryView.test.tsx` 追加深色断言）
**证据要求：** client vitest 报告；Playwright 截图（人物详情面板三个 tab 各一张，`evidence/living-town-detail-fix/playwright/`）。

## 2. 兼容性说明（旧版 HUD `SidePanel` 深底路径）

`SidePanel.tsx` 自身背景仍是深色（本 spec 禁区，不修改），`CharacterDetail`/`DiaryView` 改深字后在该深底上的对比度会下降。因为：
- 新版 HUD（`redesignedPersistentHud` 默认 `true`）是当前实际生产路径，`SidePanel` 仅在显式关闭 feature flag（dev-only localStorage override 或未来回退）时才渲染，且本身在多处 e2e spec 中已用 `pinLegacyHud` 显式钉回旧 UI 做其他能力回归（经济/战斗/需求），并非本 spec 验收目标。
- 若后续需要旧版路径同时可读，应在 `SidePanel.tsx`（禁区外）自身包一层浅色底或引入独立局部样式，超出本 spec 范围，不在此实现。

本 spec 只保证新版 HUD（`PixelPanel variant="paper"` 浅色底）的可读性，不回归旧版 HUD 路径的自动化测试（旧路径无既有 CharacterDetail 文字颜色测试基线，此前也是可读的白字深底组合，本次改动会使其变为深字深底——`SidePanel` 属于禁区，不在本 spec 修复范围内，如需后续可另开 Task）。
