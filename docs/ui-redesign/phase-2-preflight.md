# WorldX HUD 重设计 · Phase 2 前置一致性检查

> 仅检查环境与生产资源，**未实现任何 HUD**，未改 Phaser/server/API/eventBus/`window.__WX_*__`。
> 时间：2026-06-28 · Node v24.14.1 · 本机绝对路径 `<repo-root>`

## 结论速览

| 项 | 结果 |
| -- | -- |
| Phase 0 文档定位 | ✅ **已找到**（在另一 worktree，未跟踪，已原样复制进当前 worktree） |
| 生产静态资源（真实 Express 服务） | ✅ **全部 200 / image/png / 非 HTML fallback**；world assets 未被破坏 |
| Phase 1 健康（dev /ui-preview） | ✅ 200，0 个 React key 警告，0 个 404，0 个 console error |
| 生产 bundle 是否泄漏 preview | ✅ 0（已 DCE） |
| 四项验证（tsc/build/vitest×2） | ✅ 全绿 |
| **是否可进入 Phase 2** | ✅ **资源层面 GREEN，可进入**；但有 1 个结构性事项需用户确认（见「未解决阻塞项」） |

## 一、代码工作区

- `git rev-parse --show-toplevel` → `<repo-root>`
- `git branch --show-current` → `phase-1-free-movement`（HEAD `f5f911f`）
- 当前绝对路径 → `<repo-root>`（与 toplevel 一致）
- `git worktree list`：
  - `…/WorldX` → `f5f911f [phase-1-free-movement]`（**主 worktree / 设计系统所在**）
  - `…/WorldX/.claude/worktrees/practical-herschel-4d62ce` → `aead949 [phase-10-combat]`（**Phase 0 审计所在**）
- `git status --short`：仅 Phase 1 的预期改动（i18n/main.tsx/vite.config/tsconfig/package 已修改 + 一批 untracked 新文件），无意外。

### 4 个定位问题的答案

1. **Phase 0 与 Phase 1 是否同一 Git 根目录？** 同一仓库根，但**不同 linked worktree**：
   UI 重设计 Phase 0（审计）在 `phase-10-combat` worktree；资产裁切 + 设计系统（Phase 1）在 `phase-1-free-movement` 主 worktree。
2. **是否切换过 branch？** 主 worktree 始终在 `phase-1-free-movement`；Phase 0 审计是在**另一个 worktree/分支**完成的，不是同目录切分支。
3. **Phase 0 文档是否只是未跟踪文件、没进当前 worktree？** **正是如此**——7 份文档在 `phase-10-combat` worktree 中是 git untracked，从未提交，故从未传播到当前 worktree。这就是 Phase 1「找不到」的根因。
4. **是否存在多个 `docs/ui-redesign`？** **是**：当前 worktree（含 `generated-assets-*`、`phase-1-status.md`）+ `phase-10-combat` worktree（含 7 份 Phase 0 审计）。

## 二、Phase 0 文档查找结果

**已找到全部 7 份**（原始路径，未改动）：
`…/.claude/worktrees/practical-herschel-4d62ce/docs/ui-redesign/`
`current-ui-audit.md`(182行) · `component-inventory.md` · `event-contract.md` · `api-usage-map.md` · `keyboard-map.md` · `baseline-status.md` · `risk-register.md`（共 400 行）。

- 内容与「已确认摘要」**一致**（509 行 AppContent、25 个 useState、13 浮层、5 面板重复监听 `control_changed`、React Query 闲置、Esc 双语义冲突、WASD 无输入聚焦守卫、F 未实现、HP/金币多源、小屏重叠）。
- 已**原样复制**到当前 worktree：`docs/ui-redesign/phase-0-audit/`（+ `_SOURCE.md` 记录来源与基线差异）。原件未删未改。
- **未创建** `phase-0-docs-reconciliation.md`（该文件仅在「确认找不到」时创建；本次已找到，改用本前置报告承载对账）。

### ⚠️ 关键基线差异
审计基线 = `phase-10-combat`（更靠前，CLAUDE.md 称「已完成 Phase 0–4」）。该分支有
**ShopPanel / CombatPanel / NeedsHud / QuestPanel / WorldMap**（17 面板）；当前
`phase-1-free-movement` worktree **没有这 5 个面板**（仅 12 面板）。详见「未解决阻塞项 #1」。

## 三、生产静态资源验证（不是 dev server）

按项目实际部署链路验证：`client/dist`（Vite 正式构建）→ **真实 Express 服务器**（`server/src/index.ts`）。

### 路由分析（只读 server，不改）
- `/assets/map`、`/assets/characters` → world 资产处理器（`createWorldAssetHandler`，line 116–117）。
- 其余（含 `/assets/ui/worldx-wood/**`）→ `express.static(../client/dist)`（line 122）。
- `app.get("*")` → SPA fallback 回 `index.html`（line 123–125）。**含义：资源路径写错时返回的是 HTML(200)，不是 404** —— 故必须校验 `image/png` 而非 `text/html`。
- **结论：生产无需改 server**；UI 资产由 static 命中，world 资产由前置处理器命中，两者**不冲突**。

### 真实 HTTP 请求结果（Express `http://localhost:3100`，world 已加载）

| 类型 | URL | 状态 | Content-Type | 魔数 | HTML? |
| -- | -- | -- | -- | -- | -- |
| panel | `/assets/ui/worldx-wood/generated/panels/panel-medium-horizontal.png` | 200 | image/png | `89504e47` | no |
| button | `/assets/ui/worldx-wood/generated/buttons/button-primary-normal.png` | 200 | image/png | `89504e47` | no |
| HUD frame | `/assets/ui/worldx-wood/generated/hud/world-status-frame.png` | 200 | image/png | `89504e47` | no |
| dialogue frame | `/assets/ui/worldx-wood/generated/dialogue/dialogue-frame.png` | 200 | image/png | `89504e47` | no |
| icon | `/assets/ui/worldx-wood/generated/icons/icon-coin.png` | 200 | image/png | `89504e47` | no |
| manifest | `/assets/ui/worldx-wood/manifests/asset-manifest.json` | 200 | application/json | `{` | no |
| (对照) 缺失资产 | `/assets/ui/.../DOES-NOT-EXIST.png` | 200 | **text/html** | — | **YES**（证实 fallback 仅对真缺失触发） |
| world 资产（未破坏） | `/assets/map/06-background.png` | 200 | image/png | `89504e47` | no |

- 控制台/网络：5 种类型 UI 图片均真实 PNG，**无 404、无 manifest 路径错误、无 MIME 错误**。
- **关于「生产页面确认 NineSliceFrame 不退化」**：`/ui-preview` 按 Phase 1 设计为 **dev-only 且在生产被 DCE**，故生产无 wx-* 渲染面（Phase 1 未接入 HUD）。NineSliceFrame 是否退化的**根因（资产能否 200/png）已在 HTTP 层验证为 GREEN**；dev 模式实拍亦显示真实木框（非 CSS fallback，见 §四）。Phase 2 接入 HUD 后生产将拿到真实 PNG。

### dist 文件验证
- `client/dist/assets/ui/worldx-wood/generated/**` = **155 个 PNG**（Vite 已把 `public/` 原样复制到 dist）。
- `client/dist/assets/ui/worldx-wood/manifests/asset-manifest.json` 存在。
- 生产 JS 单 chunk，`grep wx-prev-section` = **0**（preview 代码完全 DCE）。

### 红线遵守
- 未改 server API；未扩大 `/assets` 代理绕过（dev bypass 仍仅限 `/assets/ui/`，world 资产 `/assets/map`、`/assets/characters` 不受影响——已实测 world 资产 200）。

## 四、Phase 1 健康状态

dev `vite`（含 `/assets/ui` bypass）+ headless Chromium 实测：

| 检查 | 结果 |
| -- | -- |
| `/ui-preview` 开发模式 | ✅ HTTP 200，正常渲染 |
| React key 警告 | ✅ 0 |
| 资源 404 | ✅ 0（即所有 NineSliceFrame 用到真实图、未退化 CSS fallback） |
| console error | ✅ 0（仅 vite 连接 / React DevTools 提示） |
| 768 宽水平溢出 | ✅ 无（Phase 1 实拍 `phase-1-evidence/preview-narrow-768.png`） |
| Nine-slice 极端拉伸 | ✅ 四角不变形（Phase 1 实拍 `preview-nineslice-1280.png` + 本次 `health-1280.png`） |
| 按钮 = 底板 + CSS 状态 | ✅（纯 CSS 主题，无烘焙文字） |
| keycap / 加减号 = DOM 文本 | ✅（`KeyboardHint` 键名、`QuantityStepper` ± 均 React 文本） |
| alias 图标显式标记 | ✅（preview 显示「别名/待确认」徽标） |
| gameplay bundle 无 preview 代码 | ✅（DCE，0 命中） |

## 五、定案（按既定结论执行，不再等待人工选择）

1. 按钮：单底板 + CSS hover/pressed/disabled。**已是 Phase 1 现状，保持。**
2. 加/减/箭头/键帽：React 文本或内联 SVG。**已是现状，保持。**
3. alias 图标：允许留在 Preview；**关键常驻 HUD 只用 exact 图标**（HUD 装配时遵守）。
4. needs-edit：Phase 2 不用，除非 CSS 可稳定补足。**遵守。**
5. UI Preview：保持 dev-only。**遵守（生产已 DCE）。**
6. 不引入 ESLint。**遵守。**
7. 不改 Phaser/server/API/eventBus 契约。**遵守。**
8. 不做 F 互动（留 Phase 3）。**遵守。**
9. 不处理 Esc 释放冲突；Phase 2 仅确保新菜单/Drawer 正确消费 Esc（`PixelModal`/`PixelDrawer` 已 `stopPropagation` + 还焦）。**遵守。**

## 六、是否可以进入 Phase 2

**可以（资源/构建/健康层面全部 GREEN）。** 生产 UI 资源验证通过，是进入 Phase 2 的硬门槛——已满足。

## 七、未解决阻塞项 / 需用户确认

1. **【结构性 · 需确认】UI 重设计跨两个 worktree。** 设计系统 + 155 资产在 `phase-1-free-movement`（当前）；
   Phase 0 审计 + 目标功能面板（Shop/Combat/Needs/Quest/WorldMap）在 `phase-10-combat`。
   **影响**：Phase 2「常驻 HUD」中
   - 可立即在当前 worktree 落地：**WorldStatusCard**（worldInfo/gameTime 已有）、**Event tab**（events 已有）、控制态 HUD（selected/controlled 已有）。
   - **暂不可落地**（功能/接口此 worktree 不存在）：商店/战斗/需求(HP·体力)/任务 相关 HUD。
   **建议（默认）**：Phase 2 先在当前 worktree 落地与现有功能对齐的常驻 HUD（世界状态 / 被控角色基本信息 / 事件），
   把 shop/quest/combat/needs 的 HUD 推迟到「这些功能并入当前分支」或「用户决定把 UI 重设计统一到 `phase-10-combat`」之后。
   *此项不阻塞资源门禁，但**会改变 Phase 2 的范围**，建议用户拍板目标 worktree/分支后再大规模接入功能型 HUD。*
2. **【生产渲染验证缺口（非阻塞）】** 生产环境无 wx-* 渲染面（preview 已 DCE、HUD 未接入），故「生产页面目视确认 NineSliceFrame」只能在 Phase 2 接入 HUD 后进行；当前以「HTTP 资产 200/png + dev 实拍真实木框」作为等价证据。
3. **【Esc/F/输入仲裁（已知，按既定结论延后）】** Esc 双语义、F 未实现、WASD 无输入聚焦守卫 —— Phase 2 仅保证新 UI 自身 Esc 行为正确，完整输入仲裁留后续输入阶段（结论 #8/#9）。

## 八、重新执行的验证

| 命令 | 结果 |
| -- | -- |
| `cd client && npx tsc --noEmit` | ✅ exit 0 |
| `cd client && npx tsc -p tsconfig.test.json` | ✅ exit 0 |
| `cd client && npm run build` | ✅ exit 0（dist 155 PNG + manifest；仅既有 chunk-size 警告） |
| `cd client && npx vitest run` | ✅ 13 文件 / 42 测试通过 |
| `npm test`（root） | ✅ 12 文件 / 57 测试通过 |
| lint | **lint unavailable**：项目无 ESLint / lint script（不伪造）。 |

---
**本步骤到此结束（仅前置检查）。** 生产 UI 资源已验证通过，满足进入 Phase 2 的门槛；
进入前建议用户就「未解决阻塞项 #1（目标 worktree/分支）」确认范围。
