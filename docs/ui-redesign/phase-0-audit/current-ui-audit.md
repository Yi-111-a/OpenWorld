# 现状 UI 审计（Phase 0）

> 范围：`client/src/ui/**`。只读审计，未改任何代码。基线对应当前 worktree（分支 `phase-10-combat`）。
> React/Phaser 边界：React 只通过 `eventBus`（Phaser.Events.EventEmitter，App 注入）与三个 `window.__WX_*` 钩子与游戏通信；
> 单击/双击/WASD/点击寻路/F 等输入逻辑**全在 Phaser**（`scenes/`、`systems/`），不在 React。

## 1. `App.tsx` 当前职责（509 行，单巨组件 `AppContent`）

`AppContent` 同时承担：
1. **路由分发**：`/create`（造世界页）、`/timeline`（回放页）、`/`（游戏主界面）；用 `useLocation`/`useNavigate`。
2. **全局服务端态拉取**：世界列表、世界信息（一次性 `useState` + `apiClient`，**未用 React Query**）。
3. **实时事件聚合**：监听 9 个 eventBus 事件，把 time/sim_event/dialogue/replay 全塞进本地 `useState`。
4. **模拟控制**：自动播放、流速倍率（`set_tick_interval`）、新时间线。
5. **过场动画编排**：日切 `transitionPhase` 状态机（含 `setTimeout` 链）。
6. **调试 overlay 开关**：4 个 overlay 布尔 → emit `toggle_debug_*`。
7. **CSS 变量注入**：`--top-ui-offset`（顶栏高度）。
8. **渲染 13 个面板**：把上述状态作为 props 散发给各浮层。

`App`（外层）只挂 `QueryClientProvider` + `BrowserRouter`（QueryClient 已配置但**几乎没被业务用到**，见 §11）。

## 2. `AppContent` 的 useState（25 个）+ 读写位置

| # | state | 写入位置 | 读取位置 |
|---|---|---|---|
| 1 | `worldsList` | getGeneratedWorlds effect | auto-redirect effect |
| 2 | `hasUserWorlds` | 同上 | `<CreateWorldPage>` prop |
| 3 | `gameTime` | `time_update` 监听 | TopBar、SceneTransition、day-transition effect |
| 4 | `worldInfo` | getWorldInfo effect（一次） | ticksPerScene/transition 派生、TopBar、WorldIntroBanner、timeline-clear effect |
| 5 | `selectedCharId` | `character_clicked` 监听 + `setSelectedCharId`（SidePanel/ShopPanel onClose） | SidePanel、ControlHud、ShopPanel、CombatPanel |
| 6 | `followedCharId` | `handleToggleFollowChar` | SidePanel |
| 7 | `events` | `sim_event` 监听（slice 50）；timeline/replay 清空 | SidePanel `events` prop |
| 8 | `simStatus` | `simulation_status` 监听 | TopBar |
| 9 | `autoPlayEnabled` | `playback_state` 监听 | handleToggleAutoPlay、TopBar |
| 10 | `speedMultiplier` | `handleSpeedChange` | TopBar |
| 11 | `isResetting` | `handleNewTimeline` | TopBar |
| 12 | `isReplaying` | `set_replay_mode`/`replay_finished` 监听 | TopBar |
| 13 | `replayProgress` | `replay_progress` 监听 | TopBar |
| 14 | `dialogueEvents` | `dialogue` 监听；timeline/replay 清空 | DialoguePanel（过滤 dismissed） |
| 15 | `dismissedIds` | `dialogue` 监听 + `onDismiss` | DialoguePanel 过滤 |
| 16 | `transitionPhase` | `scene_ending` 监听 + day-transition effect | SceneTransition |
| 17 | `lastKnownDay` | day-transition effect | day-transition effect |
| 18 | `topBarHeight` | TopBar `onHeightChange` | `--top-ui-offset` effect、WorldIntroBanner topOffset |
| 19–22 | `showWalkableOverlay` / `showRegionBoundsOverlay` / `showMainAreaPointsOverlay` / `showInteractiveObjectsOverlay` | TopBar 切换回调 + 非 dev 重置 effect | 各自 emit effect、TopBar |
| ref | `lastTimelineKeyRef` | timeline-clear effect | 同上 |

**问题**：UI 态（selected/overlay/transition）与服务端态（worldInfo/events/gameTime）混在同一个组件、同一批 useState，无分层。

## 3. useEffect 清单（约 14 个）及职责

| effect | 依赖 | 职责 | 副作用类型 |
|---|---|---|---|
| set_cycle_ticks | ticksPerScene | 通知 Phaser 每日 tick 数 | emit |
| timeline-clear | worldId/timelineId | 切换时间线时清空 events/dialogue/dismissed | setState |
| top-ui-offset | hideMainChrome/topBarHeight | 写 CSS 变量 + **RAF 触发 window resize** | DOM + RAF |
| hide-game-root | isCreateRoute | 造世界页隐藏 Phaser canvas | DOM |
| load-worlds | （一次） | 拉世界列表，空则跳 /create | apiClient |
| auto-redirect | worldsList | 空世界跳 /create | navigate |
| reset-overlays | isDevMode | 退出 dev 关调试 overlay | setState |
| emit-overlay ×4 | 各 overlay 布尔 | emit `toggle_debug_*_overlay` | emit |
| day-transition | gameTime.day 等 | 日切动画状态机（**嵌套 setTimeout 3s+1.5s**） | setState + timer |
| scene_ending | eventBus | 监听 → transitionPhase=ending | eventBus（有 off 清理） |
| load-world-info | （一次） | 拉 worldInfo | apiClient |
| replay-auto-enter | timelineId/search | `?mode=replay` 时延迟 emit start_replay（**setTimeout**） | timer + emit |
| **big-event-bundle** | eventBus | 一次性注册 **9 个** eventBus 监听（见 §4），统一 off 清理 | eventBus |

## 4. 监听 eventBus 的 effect

- **App 的 big-event-bundle**（1 个 effect 注册 9 监听）：`time_update`、`character_clicked`、`sim_event`、`simulation_status`、`dialogue`、`playback_state`、`set_replay_mode`、`replay_progress`、`replay_finished`——**有完整 off 清理**。
- App 的 `scene_ending` 单独一个 effect（有 off）。
- 面板各自监听并清理：ControlHud/NeedsHud/QuestPanel/ShopPanel/CombatPanel(`control_changed`)、MapControls(`camera_*`)、WorldMap(`map_changed`)、NeedsHud(`needs_refresh`)。
- **多处重复监听 `control_changed`**：App 不监听它（靠 `__WX_CONTROL__` 轮询读取），但 5 个面板各自独立监听同一事件 → 重复订阅、各自维护一份 controlledId 副本（见 §15、风险登记）。

## 5. 监听 window/document 的 effect

- `App`：`--top-ui-offset` effect 内 `window.dispatchEvent(new Event("resize"))`（经 RAF）。
- `pages/Timeline.tsx`：`window.addEventListener("keydown", ...)`（Esc 关闭，**有清理**）。
- `panels/TimelineManagerModal.tsx`：`document.addEventListener("keydown", ...)`（Esc，**有清理**）。
- 其余 React UI **不直接监听键鼠**——键鼠在 Phaser。

## 6. 启动 SSE / RAF / 计时器的位置

| 文件 | 机制 | 用途 | 清理 |
|---|---|---|---|
| App | RAF（一次性）| 触发 resize | ✅ cancel |
| App | setTimeout（嵌套）| 日切动画 | ⚠️ **未在卸载时清理**（见风险） |
| App | setTimeout | replay 自动进入 | ✅ clear |
| MapControls | RAF 循环 | minimap 重绘 | ✅ cancel |
| MapControls | setTimeout | hint 淡出 9s | （组件常驻） |
| NeedsHud | **setInterval 2000ms** | 轮询 `/api/needs` | ✅ clear |
| SidePanel | **setInterval 15000ms** | 轮询 `/api/characters` | ✅ clear |
| WorldIntroBanner | RAF + setTimeout 8s | 横幅淡出 | ✅ |
| SceneTransition | setTimeout（多段）| 过场相位 | ✅ |
| GodPanel | setTimeout 3.5s | flash 消息 | ✅ |
| TopBar | setTimeout 3.5s + ResizeObserver | 暂停提示 + 高度上报 | ✅ |
| CreateWorldPage | **EventSource(SSE)** + setTimeout | 造世界任务进度 | ✅（subscribe 返回 unsub） |
| CreateWorldBackground | RAF 循环 + ResizeObserver | 粒子背景 | ✅ |

## 7. 各旧面板的显示条件

| 面板 | 显示条件 |
|---|---|
| TopBar | 常驻（`!hideMainChrome`） |
| WorldIntroBanner | 有 worldInfo + 描述/prompt 且未看过 |
| SidePanel | 常驻（宽度 0↔380 折叠） |
| DialoguePanel | 有未 dismiss 的对话 |
| MapControls | 常驻 |
| WorldMap | `maps.length > 1`（单图世界隐藏）；按钮切换 |
| ControlHud | 有 selected 或 controlled 角色 |
| ShopPanel | **被控 + 选中的 NPC 有商铺**（getVendor 成功） |
| CombatPanel | **被控 + 选中另一角色 + getNeeds 成功** |
| QuestPanel | **被控才出现**（左下角，需再点 📜 展开） |
| NeedsHud | **被控**且 needs 已加载 |
| SceneTransition | 日切动画相位非 hidden |
| GodPanel / SandboxChatPanel / TimelineManagerModal | 经 TopBar 入口 `createPortal` 打开 |
| pages: CreateWorldPage `/create`、Timeline `/timeline` | 路由 |

> **可发现性问题**：QuestPanel/CombatPanel/NeedsHud/ShopPanel 全部"附身后才出现"，新玩家不附身就什么都看不到（用户实测"找不到任务/战斗"即此因）。

## 8. 各面板位置与 z-index（散落、无 token）

| 面板 | 定位 | zIndex |
|---|---|---|
| NeedsHud | absolute bottom 76 / 居中 | **39** |
| ControlHud | absolute bottom 24 / 居中 | **40** |
| CombatPanel | absolute top / right 16 | **45** |
| ShopPanel | absolute top / left 16 | **45**（与 CombatPanel 同层） |
| QuestPanel / WorldMap | absolute left/底 | **50** |
| MapControls | fixed bottom-left | 80 / 90 |
| SidePanel | fixed top/right | 1 / 90 / 91 |
| TopBar | fixed top | 100 / 9999 |
| DialoguePanel | fixed bottom / 居中 | 100 |
| WorldIntroBanner | fixed top | 160 |
| GodPanel / SandboxChatPanel | fixed 全屏 portal | 500 |
| SceneTransition | fixed 全屏 | 9999 |
| Timeline 页 | fixed 全屏 | 1200 |
| TimelineManagerModal | fixed 全屏 | 10000 |

**手写魔法数字 z-index**（39/40/45/50/80/90/91/100/160/500/1200/9999/10000），无层级语义、易冲突。

## 9. 已知可能重叠的组件

- **ShopPanel(左上 z45) vs WorldMap(左上 z50) vs WorldIntroBanner(顶部居中)**：被控 + 选 NPC + 多图世界时左上角三者抢位。
- **CombatPanel(右上 z45) vs SidePanel(右侧 z90/91 展开 380px)**：选中角色时右上战斗面板可能被右侧角色面板压住/挤出屏。
- **NeedsHud(z39, 底居中) + ControlHud(z40, 底居中) + DialoguePanel(z100, 底居中) + TutorialHint(底居中) + MapControls(左下)**：底部中线多组件叠放。
- **QuestPanel(左下 z50) vs MapControls(左下 z90)**：左下角抢位。
- 小屏（768/1024）下绝对定位全部按桌面像素硬写 → 必然重叠/溢出。

## 10. 服务端态与 UI 态混杂的位置

- `AppContent` 里 `worldInfo`/`events`/`gameTime`/`worldsList`（服务端态）与 `selectedCharId`/`overlay`/`transitionPhase`（UI 态）同级混放。
- 服务端态用**裸 `useState` + `apiClient` + 手写 cancel 标志**，而非 React Query（QueryClient 形同虚设）。
- `events`/`dialogueEvents` 在客户端内存累积（slice 50 / 无上限 dialogue），与服务端 `/api/events` 是两套真相。

## 11. 硬编码中文的位置（应收敛到 i18n）

未用 `useTranslation` 的文件：**ControlHud、NeedsHud、EventFeed、WorldMap、CombatPanel、QuestPanel、ShopPanel、CreateWorldBackground**。
典型硬编码：ControlHud「控制中/接管/释放/WASD…」、NeedsHud「体力耗尽·跑不动了」、EventFeed「事件流」、WorldMap「世界地图/（当前）」、QuestPanel「任务/任务委托/可接取…」、ShopPanel「货架/我的背包/购入成功…」、CombatPanel「战斗/攻击/命中…」、CreateWorldPage 示例 prompt。
（注意：NPC 名/物品名/任务名来自服务端，**不应**在前端翻译。）

## 12. 直接 inline style 的位置

**全部面板都用 inline `CSSProperties`**，无 CSS module / 无 className / 无 design token：
- 重灾区（20+ 个 style 对象/文件）：TopBar、DialoguePanel、GodPanel、SandboxChatPanel、CreateWorldPage。
- 暗色主题色到处复制：`rgba(20,24,32,0.8~0.92)`、`rgba(20,20,40,0.92)`、`rgba(16,20,36,0.98)`、accent `#ffe066`/`#74b9ff`。
- 与目标"木质+羊皮纸"参考图完全不符（现状是深色玻璃拟态）。

## 13. 可能监听器泄漏的位置

- App eventBus 监听**有清理**（off）——OK。
- **App 日切 `setTimeout` 链未在 effect 卸载/重入时 clear**：day 连续推进或组件重渲染可能堆叠多个延时器 → transitionPhase 抖动（风险登记 #8）。
- 5 个面板各自 `control_changed` 监听虽各自清理，但**重复订阅**同一事件（非泄漏但冗余，风险 #2）。
- StrictMode 下 effect 双执行可能导致 SSE/interval 双开（需核实是否启用 StrictMode，风险 #9）。

## 14. 可能重复请求的位置

- `apiClient.getCharacters()` 被 SidePanel(15s 轮询)、EventFeed、DialoguePanel、GodPanel、SandboxChatPanel、Timeline、CombatPanel(间接) 各自独立调用 → **同一资源多处重复拉取、无缓存共享**（React Query 没接入）。
- `getNeeds`（NeedsHud 2s 轮询）+ CombatPanel 选中时再拉一次 needs → 同角色 needs 双源。
- `getVendor`/`getInventory`/`getQuests` 在各自面板 useEffect 里裸调，刷新靠手动 `refresh()`。

## 15. 控制态（controlledId）的多副本问题

无单一来源：ControlHud/NeedsHud/QuestPanel/ShopPanel/CombatPanel 各自 `readControlledId()` 读 `window.__WX_CONTROL__` 并各自监听 `control_changed` 维护本地副本；App 用 `selectedCharId`（单击）这条独立线。重做应收敛为单一 `useControlledCharacter` + UI store。
