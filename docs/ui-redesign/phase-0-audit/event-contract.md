# eventBus 事件契约（Phase 0）

> 单一 `eventBus`（`Phaser.Events.EventEmitter`）由游戏入口创建，注入 React `App`，并被 Phaser `WorldScene`/`systems` 共用。
> 方向：`Phaser → React`（游戏通知 UI）／`React → Phaser`（UI 发指令给游戏）／`React → React`（UI 内部）／`Server → React`（服务端 tick 事件经 `systems/EventQueue` 转成 eventBus）。
> **重做红线：事件名与 payload 不改。** "后续迁移位置"指监听/发送方未来落在哪个新模块（建议）。

## 核心 gameplay 事件

| 事件名 | 方向 | Payload | 发送方 | 监听方 | 当前用途 | 后续迁移位置 |
|---|---|---|---|---|---|---|
| `character_clicked` | Phaser→React | `id: string` | WorldScene（单击精灵） | App | 设 selectedCharId | useSelectedCharacter / ui-store（Phase 3） |
| `control_changed` | Phaser→React | `{ characterId: string \| null }` | systems/Control | App? 否；ControlHud/NeedsHud/QuestPanel/ShopPanel/CombatPanel **各自** | 附身/释放变化 → 面板显隐 | **收敛**到 useControlledCharacter（Phase 2） |
| `control_take` | React→Phaser | `id: string` | ControlHud（及未来按钮） | systems/Control | 请求附身 | InteractionPrompt（Phase 3） |
| `control_release` | React→Phaser | `(无)` | ControlHud | systems/Control | 请求释放 | InteractionPrompt（Phase 3） |
| `time_update` | Server→React | `WorldTimeInfo{day,tick,timeString,period}` | systems/EventQueue | App | 更新 gameTime | useGameTime（Phase 2） |
| `sim_event` | Server→React | `SimulationEvent` | systems/EventQueue | App | 累积事件流(slice 50) | useLiveEvents / EventFeed（Phase 2） |
| `dialogue` | Server→React | `SimulationEvent`（data: DialogueEventData） | systems/EventQueue | App | 累积对话 | DialogueBox（Phase 4） |
| `simulation_status` | Server/Phaser→React | `{ status: idle\|running\|pausing\|paused\|error }` | sim 控制 | App | 运行态 | useSimulationStatus（Phase 2） |
| `needs_update` | React→Phaser | `{ characterId, hp, stamina }` | NeedsHud | systems/PlayerController | 体力 0 → 跑不动 gate | ControlledCharacterHud（Phase 2，保留 emit） |
| `needs_refresh` | React→React | `(无)` | ShopPanel/CombatPanel（用物/攻击后） | NeedsHud | 立刻刷新血条 | 由 React Query invalidate 替代（Phase 2/5/6，但保留事件兼容） |
| `map_changed` | Phaser→React | `{ ... activeMapId }` | systems/MapManager | WorldMap | 高亮当前地图 / 清选中 | ui-store map 状态（Phase 3） |
| `travel_to_map` | React→Phaser | `mapId: string` | WorldMap | systems/MapManager | 触发穿行 | SystemMenu>世界地图（Phase 2） |
| `follow_character` / `unfollow_character` | React→Phaser | `id` / `(无)` | App(handleToggleFollow)、CharacterDetail | systems/Camera | 相机跟随 | CharacterAnchorCard / 角色卡（Phase 3） |

## 相机 / 控制 / 模拟 事件

| 事件名 | 方向 | 发送方 | 监听方 | 用途 |
|---|---|---|---|---|
| `camera_zoom_in/out/fit/reset` | React→Phaser | MapControls | systems/Camera | 缩放 |
| `camera_pan_to` | React→Phaser | MapControls(minimap) | systems/Camera | 点小地图平移 |
| `camera_zoom_changed` / `camera_state` | Phaser→React | systems/Camera | MapControls | 同步缩放/视口到小地图 |
| `set_auto_play` | React→Phaser | App | sim 控制 | 自动播放开关 |
| `playback_state` | Phaser→React | sim 控制 | App | 回写 autoPlay 状态 |
| `set_tick_interval` | React→Phaser | App(handleSpeedChange) | sim 控制 | 流速（3000/倍率 ms） |
| `set_cycle_ticks` | React→Phaser | App | sim 控制 | 每日 tick 数 |
| `dev_advance_tick` | React→Phaser | （dev 工具） | sim 控制 | 手动推进一 tick |
| `toggle_debug_walkable_overlay` / `_region_bounds_overlay` / `_main_area_points_overlay` / `_interactive_objects_overlay` | React→Phaser | App(由 TopBar dev 开关) | WorldScene 调试层 | 调试 overlay |

## 过场 / 回放 事件

| 事件名 | 方向 | 发送方 | 监听方 | 用途 |
|---|---|---|---|---|
| `scene_ending` | Phaser→React | systems | App | 触发结束过场 |
| `scene_covered` | React→Phaser | SceneTransition | systems | 黑场覆盖完成可换场 |
| `scene_sync_characters` | React→Phaser | App(日切) | WorldScene | 重新同步角色 |
| `start_replay` / `stop_replay` | React→Phaser | App / 控件 | PlaybackController | 进入/退出回放 |
| `set_replay_mode` | Phaser→React | PlaybackController | App | 回写回放态(清事件) |
| `replay_init` / `replay_progress` / `replay_finished` / `replay_ended` | Phaser→React | PlaybackController | App | 回放进度/结束 |
| `tick_playback_started` / `_events_flushed` / `_complete` | Phaser↔React | PlaybackController | （回放内部） | 逐 tick 回放编排 |
| `global_event` | Phaser→React | systems | （上帝/全局） | 全局事件提示 |

## 观察
- `control_changed` 被 **5 个面板各自监听**（无统一 store）；`time_update`/`needs` 同理多处。重做应建立单一 hooks/store 订阅一次再分发（性能 + 一致性）。
- 真正的"服务端 → React"只走两条路：tick 事件经 `systems/EventQueue` 转 `sim_event`/`dialogue`/`time_update`；造世界进度走 `CreateWorldPage` 的独立 **SSE(EventSource)**。eventBus 本身不直连服务端。
