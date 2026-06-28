# 重构风险登记（Phase 0）

> 概率/影响：高/中/低。"解决 Phase"为建议落点。检测方式尽量可自动化或可复现。

| # | 风险 | 影响 | 概率 | 检测方式 | 规避策略 | 解决 Phase |
|---|---|---|---|---|---|---|
| 1 | **AppContent 巨组件拆分**：25 useState + 14 effect 耦合，拆分时易漏迁状态/effect 依赖，导致时间/事件/过场错乱 | 高 | 高 | 拆分前后对比：时间推进、事件流、日切动画、回放仍正常；React Profiler 看重渲染 | 逐块迁移（先 hooks 抽离再删旧）；保留旧路径用 feature flag；每步 typecheck+冒烟 | 2 |
| 2 | **eventBus 重复监听**：5 面板各自 `control_changed`，重做时新旧并存会双订阅/双反应 | 中 | 高 | 在监听处计数 / 同一事件触发后副作用次数；React StrictMode 下尤甚 | 收敛为单一 `useControlledCharacter` 订阅一次；旧面板停用而非并存 | 2 |
| 3 | **控制角色切换后旧状态残留**：释放/切换后 ShopPanel/CombatPanel/QuestPanel 仍持旧 controlledId 副本 | 高 | 中 | 附身 A→操作→释放→附身 B，检查面板数据是否串到 A | 单一 controlled 来源 + 释放时 `closeTransientUi()` 复位 mode/selected | 2/3 |
| 4 | **地图切换时 Modal/浮层未关**：travel/map_changed 后 ShopPanel/CombatPanel/选中浮签仍显示跨图对象 | 中 | 中 | 穿行后断言 selectedCharId 清空、上下文面板关闭 | `map_changed` 统一清 selected + 关 context 层（已在 audit §7 标注 WorldMap 行为） | 3 |
| 5 | **React Query 与本地 state 不一致**：现状裸 useState + 手动 refresh；引入 Query 后双源（如 needs/inventory）数据漂移 | 高 | 高 | 买卖/攻击/用物后对比 UI 显示 vs `/api/*` 实际值 | 单一 query key 真相 + mutation 后 invalidate；**禁前端乐观改权威值**，以服务端返回为准 | 2/5/6 |
| 6 | **Shop/Quest/Combat 相互重叠**：z45/z45/z50 + 右侧 SidePanel 380px，选中 NPC 时角部抢位 | 中 | 高 | 各分辨率截图：被控+选 NPC+多图世界 | 设计系统统一 z token + 把交易/战斗/对话收进单一"角色卡"上下文层，互斥显示 | 2/3/6 |
| 7 | **SSE 重复连接**：CreateWorldPage 的 EventSource 在重渲染/StrictMode 下重复 subscribe | 中 | 中 | 网络面板看 `/events` 流连接数；jobId 变化时旧连接是否关闭 | subscribe 返回 unsub 严格在 effect cleanup 调用；按 jobId 单连接 | 后期(造世界重做) |
| 8 | **requestAnimationFrame / setTimeout 泄漏**：App 日切 setTimeout 链未在卸载清理；anchor RAF（Phase 3）若不停会持续耗 CPU | 中 | 中 | 卸载/路由切换后 CPU 占用、定时器计数；连续日切 transitionPhase 是否抖动 | 所有 RAF/timer 在 effect cleanup 取消；anchor RAF 仅在浮签可见时运行（Phase 3 useCharacterAnchor 规范） | 2/3 |
| 9 | **StrictMode effect 双执行**：开发期 effect 跑两次，导致 SSE/interval/监听双开或事件双累积 | 中 | 中 | 确认是否启用 StrictMode；开发期看 interval/监听是否成对 | 所有 effect 幂等 + 严格 cleanup；用 ref 防重入 | 1/2 |
| 10 | **i18n 文案遗漏**：8 个组件硬编码中文（ControlHud/NeedsHud/EventFeed/WorldMap/Shop/Combat/Quest 等），重做易继续硬编码或漏 key | 中 | 高 | 切到 EN 后扫描残留中文（排除服务端名） | 基础组件全走 t()；服务端名（NPC/物品/任务）不翻译；加 lint 规则禁裸中文字面量（可选） | 1→各 Phase |
| 11 | **小屏绝对定位冲突**：所有面板按桌面像素硬写 top/left；768/1024 必溢出重叠 | 高 | 高 | 在 1280/1024/768 视口截图核对 | 结构化 HUD 分区 + clamp/safe-area + 可折叠抽屉 | 2/3 |
| 12 | **快捷键与 Phaser 输入冲突**：①Esc 同时关模态又释放附身；②文本框聚焦时 WASD 仍驱动移动 | 高 | 高 | 模态内按 Esc 看是否释放附身；输入框内打 WASD 看角色是否动 | 模态层拦截 Esc + stopPropagation；游戏键判 `activeElement`/随模态切 `keyboard.enabled` | 3 |
| 13 | **交易时前端乐观改金币**：买卖后若前端先扣金币再等服务端，失败或并发会显示错值 | 高 | 中 | buy 失败/并发时 UI 金币 vs `/api/inventory` | 一律以命令返回的 `goldAfter`/`inventory` 为准，不本地预扣；失败显示 code 不改值 | 5/6 |
| 14 | **NPC 自动反击导致 HP 来源不唯一**：玩家攻击后 AI 下一 tick 反击改服务端 hp，而 UI 有 NeedsHud(2s 轮询)+CombatPanel(攻击后)双写 | 中 | 中 | 互殴若干 tick，UI hp vs `/api/needs` | 统一 `['needs',id]` query，combat 后 invalidate；血条只读服务端结算值 | 6 |
| 15 | **回放模式与正常模式状态混杂**：set_replay_mode 清事件、isReplaying 影响多处；重做若不隔离，回放时误触发命令/实时逻辑 | 中 | 中 | 进入回放后命令按钮是否被禁用；退出后状态复位 | ui-store 增 mode=timeline/replay；回放态禁用 gameplay 命令入口 | 2/后期 |

## 跨切面建议（贯穿各 Phase）
- **不可逆/权威值一律服务端为准**：金币、hp、库存、声望、任务状态——UI 只展示命令返回值，不预改（红线 WX-SEC-REQ-001 的前端对应）。
- **单一状态来源**：controlledId、selectedCharId、gameTime、needs 各一个来源（hooks/store/query），杜绝副本。
- **每个 effect**：幂等 + cleanup + 不在 render 中遍历大数组 / 不在 render 调 `__WX_SCENE__.getCharacters()`。
- **新增即测**：基础组件与关键交互配 vitest/@testing-library + Playwright，补齐基线缺口。
