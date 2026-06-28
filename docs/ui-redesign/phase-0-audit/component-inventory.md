# 组件清单（Phase 0）

> "迁移目标"是建议（Phase 2–7 落地），不是本阶段动作。本阶段不删不改组件。
> 层级命名见 design-system（Phase 1）：persistent HUD / context overlay / dialogue / modal / system。

| 组件 | 路径 | 职责 | 显示条件 | 数据来源 | 发出的命令 | 监听事件 | 是否保留 | 迁移目标 |
|---|---|---|---|---|---|---|---|---|
| TopBar | panels/TopBar.tsx | 顶栏：世界/时间线选择、模拟状态、播放/暂停、流速、dev、入口(god/sandbox/timeline) | 常驻 | getGeneratedWorlds/getTimelines/switchWorld/loadTimeline/setDevTick；props | switchWorld/loadTimeline/setDevTick；portal 打开 god/sandbox/timeline | 无 | 拆分 | → WorldStatusCard + SystemControls + SystemMenu（Phase 2） |
| MapControls | panels/MapControls.tsx | 小地图 + 相机缩放/适配 + 提示 | 常驻 | 无（eventBus） | camera_zoom_in/out/fit/reset、camera_pan_to | camera_zoom_changed、camera_state | 保留(调整) | 缩放并入 SystemControls/相机控件；调试开关进 SystemMenu>开发者 |
| WorldMap | panels/WorldMap.tsx | 多地图节点列表 + 快速穿行 | maps>1；按钮切换 | getMaps；__WX_MAP__ | travel_to_map | map_changed | 保留(适配) | 进 SystemMenu>世界地图（Phase 2 入口，Phase 后期重做） |
| SidePanel | panels/SidePanel.tsx | 右侧角色列表 + 详情容器（含 CharacterDetail/EventFeed） | 常驻(折叠) | getCharacters(15s 轮询)；props | onSelect/onToggleFollow 回调 | 无 | 拆分/弱化 | 角色列表 → 可选抽屉；详情 → CharacterProfile（Phase 7）；不再自动弹出 |
| CharacterDetail | panels/CharacterDetail.tsx | 角色资料/历史/记忆 + 人设编辑 | 由 SidePanel 渲染（单击角色） | getCharacterDetail/getMemories/getLocations/getEvents/patchCharacterProfile | patchCharacterProfile | 无 | 适配迁移 | → CharacterProfile（Phase 7）；改为"详情"主动打开，不随单击自动出现 |
| ControlHud | panels/ControlHud.tsx | 接管/释放按钮 + 移动提示 | 有 selected/controlled | 无 | control_take、control_release | control_changed | 替换 | → InteractionPrompt + ControlledCharacterHud（Phase 2/3） |
| NeedsHud | panels/NeedsHud.tsx | 被控角色 ❤️/⚡ 两条 | 被控 + needs 加载 | getNeeds(2s 轮询) | needs_update | control_changed、needs_refresh | 替换 | → ControlledCharacterHud 的 StatBar（Phase 2） |
| ShopPanel | panels/ShopPanel.tsx | 商铺货架/钱包/背包/买卖/用物 + 声望条 | 被控 + 选中有商铺 NPC | getVendor/getInventory + buy/sell/useItem | buy/sell/useItem；needs_refresh | control_changed | 重做 | → 角色卡内"交易"上下文视图（Phase 5/6） |
| CombatPanel | panels/CombatPanel.tsx | 目标血条 + 攻击按钮 | 被控 + 选中另一角色 + needs 加载 | getNeeds + attack | attack；needs_refresh | control_changed | 重做 | → 角色卡内"攻击"动作 + 战斗 HUD（Phase 6） |
| QuestPanel | panels/QuestPanel.tsx | 任务列表（接取/交付） | 被控才出现（左下，再点展开） | getQuests + acceptQuest/completeQuest | acceptQuest/completeQuest | control_changed | 重做 | → QuestTracker(HUD) + QuestJournal(Modal)（Phase 2/6） |
| EventFeed | panels/EventFeed.tsx | 最近事件列表（嵌在 SidePanel） | events>0 | getCharacters/getLocations；events prop | 无 | 无 | 适配迁移 | → EventFeed Drawer（Phase 2 折叠入口） |
| DialoguePanel | panels/DialoguePanel.tsx | 多轮对话浮窗 | 有未 dismiss 对话 | getCharacters；events prop | onDismiss | 无 | 重做 | → DialogueBox（Phase 4） |
| GodPanel | panels/GodPanel.tsx | 上帝模式：广播/低语 | TopBar 入口 portal | getCharacters + godBroadcast/godWhisper | godBroadcast/godWhisper | 无 | 保留(适配) | 进 SystemMenu>上帝模式；外框换设计系统 |
| SandboxChatPanel | panels/SandboxChatPanel.tsx | 与 NPC 沙盒聊天 | TopBar 入口 portal | getCharacters + sandboxChat* | sandboxChat* | 无 | 保留(适配) | 进 SystemMenu>沙盒聊天；外框换设计系统 |
| WorldIntroBanner | panels/WorldIntroBanner.tsx | 世界开场横幅 | 有描述且未看过 | 无（props） | 无 | 无 | 保留(适配) | 重做为统一 toast/banner（Phase 2/后期） |
| SceneTransition | panels/SceneTransition.tsx | 日切全屏过场 | 过场相位非 hidden | 无（props） | onCovered/onComplete | 无 | 保留 | 基本保留；样式对齐设计系统 |
| TimelineManagerModal | panels/TimelineManagerModal.tsx | 世界/时间线管理模态 | TopBar 入口 portal | getAllTimelinesGrouped + delete* | delete* | document keydown(Esc) | 保留(适配) | 进 SystemMenu>时间线；用 PixelModal 包壳 |
| LanguageToggle | components/LanguageToggle.tsx | 中/英切换 | 内联使用 | 无 | toggleLanguage() | 无 | 保留 | 进 SystemControls（Phase 2） |
| CreateWorldPage | pages/CreateWorldPage.tsx | 造世界页（prompt/进度/样例） | 路由 /create | createWorld/getCurrentJob/subscribeJobEvents/switchWorld… | createWorld/cancel/switchWorld | SSE(EventSource) | 保留(后做) | 独立流程，重设计优先级低（Phase 后期） |
| Timeline | pages/Timeline.tsx | 全屏事件时间线/回放浏览 | 路由 /timeline | getEvents/getCharacters/getLocations | navigate | window keydown(Esc) | 保留(后做) | 对齐设计系统（Phase 后期） |
| CreateWorldBackground | pages/CreateWorldBackground.tsx | 造世界页粒子背景 canvas | /create 背景 | 无 | 无 | 无 | 保留 | 保持 |

## 不属于本次重做（红线：禁改）
- `client/src/scenes/**`（BootScene、WorldScene）—— Phaser 地图/角色/标签渲染、单击/双击/输入。
- `client/src/systems/**`（CameraController、PlayerController、CharacterMovement、PathfindingManager、MapManager、PlaybackController、EventQueue、map-state、player-movement）—— 游戏引擎逻辑。
- `client/src/ui/services/api-client.ts` —— 请求层（复用，不重写）。
- `eventBus` 与 `window.__WX_*` 契约、i18n（`client/src/i18n/**`）。
