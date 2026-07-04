# 人物详情面板可读性修复（spec/027，WX-UX-REQ-010）证据说明

- Git commit（工作树起点）: fa3128ce1efbd6d007be8def58ff20f24549b36e（分支 phase-1-free-movement，工作树含本任务未提交改动 + 另两个并行代理的 server/persona 改动）
- Node: v24.14.1
- UTC: 2026-07-04（e2e 运行）
- 工作目录: C:\Users\yiyin\Desktop\openworld\WorldX（仓库根）

## 根因

`CharacterDetail.tsx`（历史/记忆/日记三个 tab）被两个宿主复用：
- 旧版 HUD `SidePanel.tsx`：深色背景，原有白/浅灰内联字色可读。
- 新版 HUD（`isRedesignedHudEnabled()` 默认 `true`）`CharacterProfileAdapter` → `PixelModal` →
  `PixelPanel variant="paper"`：羊皮纸浅色背景（`--wx-color-paper-100 #f8f0da`）。

`CharacterDetail.tsx`/`DiaryView.tsx` 内部文字色全部是内联 `style={{ color: "#fff"/"#ccc"/"#aaa"/... }}`
写死的浅色，覆盖了 `PixelPanel`/`NineSliceFrame` CSS fallback 本已设置好的深色 token
（`.wx-frame-fallback--paper { color: var(--wx-color-ink-900) }`），导致在浅色羊皮纸底上文字对比度不足。

修法：不改全局 token、不改 `PixelPanel`/`NineSliceFrame`/`SidePanel`；只在
`CharacterDetail.tsx`/`DiaryView.tsx` 内部定义局部深色调色板并替换所有内联颜色。

## 改动文件

- `client/src/ui/panels/CharacterDetail.tsx`
- `client/src/ui/components/character/DiaryView.tsx`
- 新增测试：`client/src/ui/panels/__tests__/CharacterDetail.readability.test.tsx`
- 追加测试：`client/src/ui/components/character/__tests__/DiaryView.test.tsx`
- 新增 e2e：`e2e/living-town-detail-readability.spec.ts`
- 新增 spec：`spec/027-living-town-detail-readability.md`

## 配色对照（改前 → 改后）

| 用途 | 改前 | 改后 |
|---|---|---|
| 角色名标题 | `#fff` | `#3a2f1b`（DETAIL_INK_PRIMARY） |
| role/次级摘要 | `rgba(255,255,255,0.55)`/`0.7` | `#6b5b3f`（次级）/`#3a2f1b`（role 强调） |
| location/emotion/action 状态行 | `#aaa` | `#6b5b3f` |
| tab 标签（选中/非选中） | `#fff`/`#888` | `#3a2f1b`/`#6b5b3f` |
| 历史时间戳 | `#666` | `#6b5b3f` |
| 对话正文/事件摘要 | `#ddd` | `#3a2f1b` |
| 说话人名（强调色） | `#74b9ff`（浅蓝） | `#1f4e8c`（深蓝，DETAIL_ACCENT_SPEAKER） |
| "对谁说" 次级文字 | `#bbb` | `#6b5b3f` |
| 内心独白 | `#b2bec3` | `#6b5b3f` |
| 事件类型标签（typeColor） | dialogue `#fdcb6e`/movement `#74b9ff`/action_start `#00b894`/action_end `#95a5a6`/default `#888` | `#8a5a00`/`#1f4e8c`/`#0f6b45`/`#8a7a5c`/`#6b5b3f`（原色相基础上加深） |
| 记忆 tab 类型标签+内容 | `#888` + 继承 `#ccc` | `#6b5b3f` + `#3a2f1b` |
| 无数据占位 | `#666` | `#6b5b3f` |
| 保存成功/失败提示 | `#8df3cf`/`#ffb0b0` | `#1e6b4f`（DETAIL_ACCENT_SUCCESS）/`#9b2c2c`（DETAIL_ACCENT_ERROR） |
| 编辑器字段标签/输入框文字 | `#aaa`/`#e8e8ea` | `#6b5b3f`/`#3a2f1b` |
| 编辑/取消/保存按钮文字 | `#ccc`/`#ccc`/`#eaf5ff` | `#6b5b3f`/`#6b5b3f`/`#1f4e8c` |
| 跟随按钮（选中态） | `#dff3ff` | `#0a3d62` |
| DiaryView 当前日期 | `#ddd` | `#3a2f1b`（DIARY_INK_PRIMARY） |
| DiaryView 正文 | `#ddd` | `#3a2f1b` |
| DiaryView 翻页按钮（启用/禁用） | `#e0e0e0`/`#666` | `#3a2f1b`/`#8a7a5c`（DIARY_INK_MUTED） |
| DiaryView 加载占位 | `#888` | `#6b5b3f` |
| DiaryView 错误占位 | `#ffb0b0` | `#9b2c2c`（DIARY_ACCENT_ERROR） |

所有新色值的 WCAG 相对亮度均 < 0.35（disabled 态 `DETAIL_INK_MUTED`/`DIARY_INK_MUTED` 约 0.201，
< 0.55 阈值），在浅色羊皮纸底（`--wx-color-paper-100 #f8f0da` 亮度约 0.86）上对比度充足。

## 兼容性

只改 `CharacterDetail.tsx`/`DiaryView.tsx` 局部内联样式；未改
`client/src/ui/styles/tokens.css`、`PixelPanel.tsx/css`、`NineSliceFrame.tsx/css`、`PixelModal.tsx/css`、
`SidePanel.tsx`。旧版 HUD（`SidePanel` 深色背景）路径本次改动后文字变暗，对比度会下降——
该路径为 dev-only feature-flag 回退且是本 spec 明确排除的范围（详见 spec/027 §2），
不在验收目标内。

## 测试结果（离线，无外网无 key）

- 新增/修改测试文件单独运行：
  `npx vitest run src/ui/panels/__tests__/CharacterDetail.readability.test.tsx src/ui/components/character/__tests__/DiaryView.test.tsx`
  → 2 files passed, 10 tests passed。
- client 全量 vitest（`client/` 目录，jsdom）：69 files passed, 397 tests passed（0 破坏）。
- 根 `npm run verify`：
  - structure validation OK（20 项）
  - trace-link check OK
  - typecheck-server / typecheck-client OK
  - 根 vitest：125 files passed, 947 tests passed
  - **overall: OK (exit 0)**（evidence/phase-0/2026-07-04_02-13-47-fa3128c）

## e2e 自建环境（不触碰 3100/3200 开发实例）

沿用 `e2e/living-town-stage.spec.ts` 头部的做法：
1. 世界拷贝：`output/worlds/structure-play` → 会话临时目录（含 timelines DB，完全隔离）。
2. 服务端：`PORT=3131 WORLD_DIR=<拷贝> npx tsx src/index.ts`（cwd=server/，离线无 key）。
3. e2e 客户端：`WX_E2E_SERVER=http://localhost:3131 WX_E2E_CLIENT_PORT=3211 npx vite --config e2e/vite.e2e.config.ts`。
4. 运行：`WX_E2E=1 WX_E2E_BASE_URL=http://localhost:3211 npx playwright test e2e/living-town-detail-readability.spec.ts` → 1 passed。
5. 收尾：只结束本会话启动的两个后台进程（按端口反查真实 PID 后 `Stop-Process -Force` 精确终止，
   未使用任何全局 `taskkill`；收尾后确认 3131/3211 均无监听）。

## 截图对应

| 截图 | Tab | 说明 |
|---|---|---|
| `playwright/detail-history-tab.png` | 历史 | 时间戳/事件类型/说话人名/对话正文/内心独白均为深色，清晰可读 |
| `playwright/detail-memory-tab.png` | 记忆 | 类型标签+内容均为深色 |
| `playwright/detail-diary-tab.png` | 日记 | 正文/日期/翻页按钮均为深色 |

## 追踪矩阵待补条目（harness/requirement-traceability.json 为本任务禁区，由统一登记流程补录）

```jsonc
{ "id": "WX-UX-REQ-010", "status": "implemented", "acceptanceCriteria": ["WX-UX-AC-010"],
  "tasks": [],
  "tests": [
    "client/src/ui/panels/__tests__/CharacterDetail.readability.test.tsx",
    "client/src/ui/components/character/__tests__/DiaryView.test.tsx"
  ],
  "evidence": ["evidence/living-town-detail-fix"] }
```

## 已知限制

- 旧版 HUD `SidePanel`（深色背景）路径的可读性不在本 spec 验收范围内（详见 spec/027 §2），
  如需求，需在 `SidePanel.tsx`（本任务禁区）自身另包浅色底或独立局部样式，超出本次改动范围。
