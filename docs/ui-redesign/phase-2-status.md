# WorldX React HUD 重设计 · Phase 2 状态报告（常驻探索 HUD 接入）

> 把普通探索状态做成已批准布局：左上世界状态卡 / 右上系统控制 / 左下被控角色 HUD /
> 左侧任务追踪 / 右侧事件入口 / 底部新手提示；地图为视觉主体（探索时 >75% 不被遮挡）。
> Node v24.14.1 · 分支 `phase-1-free-movement`（已合并 `phase-10-combat`）。

## 0. 前置：worktree 合并（方案 2）

Phase 1 设计系统在 `phase-1-free-movement`、功能 API/面板在 `phase-10-combat`。本阶段先：
1. 提交 Phase 1 设计系统（`90818b5`）。
2. `git merge phase-10-combat`（`e62b3e2`）—— phase-1 是其祖先，39 个功能提交并入；唯一冲突
   `client/src/main.tsx`（保留多图 `boot()` + dev `/ui-preview`）。现单分支同时具备设计系统 +
   needs/quests/economy/combat/reputation API + 对应面板。合并后基线全绿（client tsc/build 0 ·
   client vitest 42 · root vitest 339）。

## 1. 新增文件

- 配置/状态：`config/ui-features.ts`、`state/HudUiProvider.tsx`
- Hooks：`hooks/{useEventBus,useControlledCharacter,useGameTime,useSimulationStatus,useTutorialProgress,useUnreadEvents,useHudLegacyActions}`
- 布局：`layout/{GameUiRoot,PersistentHudLayer,ContextLayer,InteractionLayer,ModalLayer,SystemLayer,hud-legacy-actions}` + `styles/hud-layout.css`
- Query：`queries/{query-keys,world-queries,character-queries,needs-queries,inventory-queries,quest-queries}`
- HUD 组件：`components/hud/{WorldStatusCard,SystemControls,ControlledCharacterHud,QuestTracker,EventFeedButton,TutorialHint}` + `hud.css`
- System：`components/system/{SystemControls 关联,SpeedMenu,SystemMenu}`
- 事件：`components/events/EventFeedDrawerAdapter`
- 测试：`hooks/__tests__/useControlledCharacter` + `components/hud/__tests__/{_helpers,TutorialHint,SystemControls,ControlledCharacterHud,QuestTracker,EventFeedButton}` + `layout/__tests__/GameUiRoot`
- 证据：`docs/ui-redesign/phase-2-evidence/*`

## 2. 修改文件（最小 / 附加）

| 文件 | 改动 | 性质 |
| -- | -- | -- |
| `ui/App.tsx` | Feature flag 分支：新 HUD 路径挂 GameUiRoot、停挂 TopBar/SidePanel/MapControls/ControlHud/NeedsHud；提升 God/Sandbox 渲染；legacyActions 桥；`--top-ui-offset` 在新 HUD 置 0 | 附加分支，**保留全部既有 effect/state/旧分支**，非重写 |
| `panels/QuestPanel.tsx`、`panels/WorldMap.tsx` | 各加可选 `openSignal?: number`（nonce 变化即打开），默认 undefined → 既有自切换不变 | 纯附加（同 EventFeed `embedded` 思路；二者不在 Phase 2 禁改清单） |
| `i18n/en.json`、`zh.json` | 新增 `ui.hud/tutorial/system/quest`（中英） | 附加键 |

未改：scenes/systems/server、api-client 请求语义、eventBus 事件名/Payload、`window.__WX_*__`、单击/双击/WASD/点击寻路、`/ui-preview`、服务端权威状态。

## 3. Feature flag

`config/ui-features.ts` → `isRedesignedHudEnabled()`：默认 `redesignedPersistentHud=true`（生产用新 HUD）；
**dev** 可用 `localStorage["worldx.ui.redesignedHud.v1"]="0"` 切回旧 chrome 做回归对照。非 window 全局。
新旧 HUD **互斥挂载**（App 三元分支）。

## 4. 旧组件挂载变化（flag ON）

- **停挂**（被新 HUD 替代）：`TopBar`→WorldStatusCard+SystemControls+SystemMenu；`NeedsHud`→ControlledCharacterHud(HP/体力)；`ControlHud`→ControlledCharacterHud+TutorialHint；`MapControls`→SystemControls(暂停/速度)+SystemMenu(开发者)；`SidePanel`（其常驻事件列表由事件抽屉取代）。
- **保留不变**（情景/旧功能）：`DialoguePanel`、`WorldMap`、`ShopPanel`、`CombatPanel`、`QuestPanel`、`SceneTransition`、`WorldIntroBanner`。
- **提升渲染**（原在 TopBar 内）：`GodPanel`、`SandboxChatPanel` 由 App 用桥状态渲染。
- 旧组件文件**未删除**；`TimelineManagerModal` 暂未在新 HUD 暴露入口（延后）。

## 5. AppContent 暂时保留的 state

`gameTime/worldInfo/events/dialogueEvents/dismissedIds/selectedCharId/followedCharId/simStatus/autoPlayEnabled/speedMultiplier/replay*/transition*/lastKnownDay/overlay*` 等全部保留（驱动 SceneTransition、对话、情景面板、旧分支）。
新增迁移桥 state（有注释）：`useNewHud/godOpen/sandboxOpen/questOpenSignal/worldMapOpenSignal`。`events` 透传给 GameUiRoot 供事件抽屉/未读复用。

## 6. 单一 controlled character 数据源

`useControlledCharacter`（Provider）= React HUD 中 controlled id 的**唯一来源**：仅此处监听一次
`control_changed` + 读 `__WX_CONTROL__`，经 context 下发。新 HUD 各组件不再各自监听（取代旧 5 面板重复订阅）。
旧 NeedsHud/QuestPanel 等在 flag ON 时不挂载，故无重复监听。

## 7. Query keys 与策略

`world / worldTime / characters / character(id) / needs(id) / inventory(id) / quests(id)`。
- needs/inventory/quests **仅在 controlled id 存在时 enabled**；key 含角色 id 且**不 keepPreviousData** → 切换角色绝不串旧数据，切换时显示 loading。
- **needs 查询 2s 轮询取代旧 NeedsHud 轮询**，并把 `needs_update {characterId,hp,stamina}` **重新广播给场景**（保住体力/跑步逻辑）；二者不并存。
- inventory 15s / quests 20s 低频 fallback refetch（反映 AI 引起的服务端变化）；本阶段无 buy/sell/use/accept/complete mutation；不复制 query data 进本地 state、不乐观改权威值。

## 8. eventBus listeners（HUD 侧）

仅经 hooks 单点监听：`control_changed`(useControlledCharacter)、`time_update`(useGameTime)、`simulation_status`/`playback_state`/`set_replay_mode`(useSimulationStatus)。
**未二次订阅 `sim_event`**（未读由 App 既有 events 数组派生）。HUD 发出：`set_auto_play`/`set_tick_interval`(系统控制)、`needs_update`(needs 查询桥接)。均复用既有事件，无新增事件名。

## 9. pointer-events 验证

`GameUiRoot`/各 layer/各 anchor = `pointer-events:none`；仅卡片/按钮 = `auto`（`.wx-hud-anchor > *`）。
实测（headless）：HUD 仅占边缘，地图中心大面积空白（探索 >75% 可见，见 1920 证据）；Drawer/SystemMenu 打开时各自遮罩拦截误触。布局结构测试 `GameUiRoot.test` 断言根/锚点/控件结构。
（完整"点空白穿透到 Phaser 寻路"的交互式断言需交互驱动，本环境以 CSS 规则 + 单测结构 + 实拍布局佐证。）

## 10. production asset 验证

真实 Express(:3100) 6 类资源全部 **200 / image/png**（见 `phase-2-evidence/prod-asset-verification.txt`）。
生产构建：preview 代码 DCE（JS bundle `wx-prev-section`=0）。

## 11. 响应式结果

| 宽度 | 结果 | 证据 |
| -- | -- | -- |
| 1920×1080 | 完整布局，地图 >75% 可见 | `exploration-1920-zh.png` |
| 1280×720 | 完整，不重叠 | `exploration-1280-zh-default.png` / `-en.png` |
| 1024×768 | 紧凑，不重叠 | `exploration-1024-zh.png` |
| 768×1024 | WorldStatusCard/角色 HUD 紧凑、QuestTracker 隐藏、事件入口移至下方、提示换行、**无水平溢出** | `exploration-768-zh.png` |

## 12. i18n

固定文案全部 `ui.*`（中英）。实拍双语：zh「双击任意人物附身 · WASD 移动 · 点击地面寻路」/
en「Double-click anyone to possess · WASD to move · Click ground to path」（`zoom-tutorial-zh/en.png`）。
**两种语言均无 "F 互动"**。动态人物名/世界名/任务名不入翻译。

## 13. 性能检查

- WorldStatusCard `React.memo`，不消费 needs/inventory → 不因其更新重渲染。
- GameUiRoot 记忆化 `Layers`：events 变更只重渲染消费 EventsContext 的未读徽标/抽屉，非整树。
- ControlledCharacterHud/QuestTracker `React.memo` + 仅附身时挂载子组件（query 仅 enabled 时启用）。
- 单一 `control_changed`/`time_update`/`sim_event`(App) 订阅；needs 单一 2s 轮询；**未新增 RAF / 第二个 EventSource / sim_event 二次订阅**；旧轮询/监听在 flag ON 时随旧组件卸载而消失。
- 正常游戏不加载 `/ui-preview` 代码（DCE）。

## 14. 测试结果

| 项 | 结果 |
| -- | -- |
| client typecheck (`tsc --noEmit`) | ✅ 0 |
| client test typecheck (`tsc -p tsconfig.test.json`) | ✅ 0 |
| client vitest | ✅ **20 文件 / 58 测试**（含 16 新 HUD 测试） |
| root vitest | ✅ **54 文件 / 339 测试**（合并基线未回退） |
| client build | ✅ 0（preview DCE） |
| production preview asset | ✅ 6/6 200 image/png |
| lint | **lint unavailable**：项目无 ESLint / lint script（不伪造） |

新测试覆盖：useControlledCharacter（单监听+清理+种子/更新）、TutorialHint（双语文案/无 F/dismiss 持久化）、
SystemControls（速度发 set_tick_interval、暂停发 set_auto_play）、ControlledCharacterHud（无控制不渲染/有控制显示/needs 失败独立降级）、
QuestTracker（仅 accepted/最多 3/无则隐藏）、EventFeedButton（未读计数/important）、GameUiRoot（布局结构）。

## 15. 浏览器证据（`docs/ui-redesign/phase-2-evidence/`）

`exploration-{1920,1024,768}-zh.png`、`exploration-1280-{zh-default,en}.png`、`hud-overview-1600-zh.png`、
`zoom-{world-status,system-controls,event-tab,tutorial-zh,tutorial-en}.png`、`prod-asset-verification.txt`。

## 16. 已知问题 / 本阶段未做（按要求）

- **F 互动尚未实现**（留 Phase 3）；TutorialHint 文案如实只讲双击/WASD/点击寻路。
- **人物单击行为未改**（仍由 Phaser 触发 selectedCharId → 旧情景面板）。
- **对话、商店、任务日志、战斗、角色详情仍为旧实现**（未做新 DialogueBox/ShopWindow/QuestJournal/战斗条/人物浮签）。
- **Esc 与释放附身冲突未整体解决**：新 Modal/Drawer 各自正确消费 Esc（`stopPropagation`+还焦），完整输入仲裁留后续输入阶段。
- **SidePanel 的角色列表/跟随**：flag ON 时未在新 HUD 复刻（角色仍可经地图点击选中）；后续阶段补。
- **TimelineManagerModal** 未在新 HUD 暴露入口；`WorldStatusCard` 暂不显当前地图名（无干净数据源时按"仅真实数据存在"省略）。
- **PortraitFrame** 暂用 fallback 图标（无干净头像 URL 源）。
- **WASD 输入聚焦守卫**未加（留输入阶段）。
- 交互式点击穿透/抽屉开关/possess 的**实拍**未做（无交互浏览器驱动）；以 CSS 规则 + 单测 + 实拍布局佐证。

## 17. alias 图标在关键 HUD 中的使用

关键常驻 HUD 仅用 **exact** 图标（heart/stamina/coin/quest/scroll/character/inventory/menu/play/pause/world-map/settings 等）。
alias 图标（follow/memory/reputation*/debug）**未用于关键 HUD 按钮**；SystemMenu 开发者工具用 `debug`(alias=tools) 但**带文字标签**，满足"alias 不用于无文字的关键按钮"。

## 18. Phase 3 前置事项

1. F 互动 + 统一互动入口（对话/交易/攻击）+ 输入聚焦守卫 + Esc 仲裁（Modal/Drawer 优先于释放附身）。
2. 人物单击 → 轻量浮签（替代当前自动弹面板）。
3. 新 DialogueBox / ShopWindow / QuestJournal / CharacterProfile / 战斗上下文条（替换旧实现）。
4. 角色列表/跟随、当前地图名、背包窗、TimelineManagerModal 入口的 HUD 化。
5. 真实头像 URL 接入 PortraitFrame。

---
**Phase 2 到此完成（仅常驻探索 HUD 接入）。未进入 Phase 3，未实现 F 互动/人物浮签/新对话框。**
每部分均已提交：Part 3 `ce46870` · 4 `7b73049` · 5 `af48899` · 6 `68dce35` · 7 `509e0d2` · 8 `ef31174` · 9 `b3f499e`（+ 本 Part 10 证据/文档）。
