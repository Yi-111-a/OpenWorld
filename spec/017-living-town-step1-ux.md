# Spec 017 — 活小镇第一步·体验面（快进档 + NPC 日记视图）

> 依据 `docs/living-town-plan.md` §4.1（快进）与 §5 第一步（日记视图）。
> 模块前缀：`WX-UX`（体验面/UX，新前缀，经检索全仓无占用）。
> 红线沿用：LLM 永不直接改权威状态（WX-SEC-REQ-001）；离线无 key 全绿；
> `simulation-engine.ts` 与 `server/src/agent-brain/**` 零改动 —— 快进只通过
> **新路由端点循环调用现有 `simulateTick()`** 实现；日记端点**只读、零 LLM、零挂钟、零未播种随机**。

## 范围与非目标

- 范围：客户端快进档 ×8/×16 与演出降级、「跳到明早」批量推进端点、确定性 NPC 日记端点、客户端日记面板、Playwright 截图证据。
- 非目标（另属其他任务/代理）：快进期间 LLM 会话降采样（唤醒制，属 agent-brain 侧）；作息/计划系统本体；第0档规则层对话降级的引擎内实现。
  本 spec 的快进只保证**演出降级**（客户端不逐帧插值）与**批量推进**（服务端循环现有 tick）。

---

### WX-UX-REQ-001 快进档 ×8/×16（时间流速扩展 + 演出降级）
**状态：** implemented
**描述：** 现有时间流速控件（×0.5/×1/×2，基准 3000ms/tick，经 `set_tick_interval` 事件调节客户端 tick 节流间隔）扩展为 ×0.5/×1/×2/×8/×16 五档。当 tick 节流间隔低于降级阈值 1000ms（即 ×8/×16 档）时，客户端演出降级：不逐事件排演出队列（对话气泡/移动插值动画为 0），改为每 tick 直接快照刷新（`scene_sync_characters` → `syncCharactersFromServer`），并跳过日终幕布等待。
**验收：**
- WX-UX-AC-001a：速度档常量恒等于 `[0.5, 1, 2, 8, 16]`；选 ×8 发出 `set_tick_interval` = 375（=round(3000/8)），选 ×16 发出 188（=round(3000/16)）。组件测试逐值断言。
- WX-UX-AC-001b：`shouldDegradePlayback(intervalMs)` 对 375/188 返回 true，对 6000/3000/1500 返回 false（阈值 1000ms，纯函数单测逐值断言）。
- WX-UX-AC-001c：×16 档下每 tick 客户端节流间隔 ≤ 188ms，即推进 1 游戏日（cycleTicks 个 tick）的客户端节流总时长 ≤ ×1 基准的 1/16 ≤ 基准 1/8（要求满足）。降级路径演出事件排队数为 0（实现层保证：降级分支不 emit 单事件）。
**测试映射：** WX-UX-TEST-001（client：`SpeedMenu`/`SystemControls` 组件测试 + `playback-degrade` 纯函数测试）
**证据要求：** client vitest 报告 + Playwright 截图（快进控件含 ×8/×16 与「跳到明早」按钮）。

### WX-UX-REQ-002 「跳到明早」批量推进端点（引擎零改动）
**状态：** implemented
**描述：** 新增 `POST /api/fastforward/skip-to-morning`：从当前 `{day D, tick T}` 出发，循环调用现有 `appContext.simulationEngine.simulateTick()`（经 `beginSimulationTick` 活动守卫）直至世界时间到达 `{day D+1, tick 0}`；循环硬上限 `cycleTicks + 1` 次防死循环；每 tick 照常向 eventBus 发 `tick_events`（websocket 订阅方不缺帧）。模拟忙（已有 tick 在跑）时 409 拒绝且零推进。引擎内部一行不改。
**验收：**
- WX-UX-AC-002a：从 `{day:1, tick:T}`（cycleTicks=8 的注入引擎）调用一次 → 响应 `{ok:true, ticksAdvanced: 8-T, targetReached:true}` 且终点时间 `{day:2, tick:0}`（T=0 与 T=5 两组 supertest 断言）。
- WX-UX-AC-002b：忙碌时（活动守卫计数 >0）→ HTTP 409 且 `ticksAdvanced` 为 0（引擎调用次数为 0）。
- WX-UX-AC-002c：注入「永不进位」的坏引擎 → 循环在 `cycleTicks+1` 次后停止，响应 `targetReached:false`（有界性断言）。
- WX-UX-AC-002d：`server/src/simulation/simulation-engine.ts` 与 `server/src/agent-brain/**` 零改动（git diff 审查项）。
**测试映射：** WX-UX-TEST-002（`test/fast-forward-endpoint.test.ts`，supertest + 注入假引擎）
**证据要求：** 根 vitest 报告；离线 `npm run verify` 全绿。

### WX-UX-REQ-003 确定性 NPC 日记端点（只读、零 LLM）
**状态：** implemented
**描述：** 新增只读 `GET /api/diary/:characterId?day=N`：从该角色**记忆库**（`memories` 表）与**事件流**（`events` 表）按游戏日 N 确定性模板拼接第一人称日记，含四节：作息完成情况（action_start/action_end 事件统计与列举）、对话摘要（dialogue 事件按会话去重、列对方与首句）、重要记忆（importance ≥ 7 前 3 条）、心情（当日记忆 emotionalValence 均值分档：>0.3 不错 / <-0.3 低落 / 否则平静）。不调 LLM、不读挂钟、无未播种随机、不写任何状态。`day` 缺省为当前游戏日。
**验收：**
- WX-UX-AC-003a：同一世界状态下连续两次调用，响应体 JSON 序列化逐字节相同（确定性断言）。
- WX-UX-AC-003b：固定 fixtures（内存 SQLite 播种记忆+事件）→ 四节内容与排序符合模板（节内按 gameTick 升序、同 tick 按 id 字典序；重要记忆按 importance 降序、tick 升序、id 字典序取前 3）逐条断言。
- WX-UX-AC-003c：`day` 非正整数 → 400；未知 characterId → 404；调用前后 `memories`/`events` 行数不变（只读断言）。
- WX-UX-AC-003d：无当日数据时输出固定的「平静的一天」空日记模板（非报错）。
**测试映射：** WX-UX-TEST-003（`test/diary-endpoint.test.ts`：composeDiary 纯函数 + supertest 路由 + 只读/确定性断言）
**证据要求：** 根 vitest 报告；离线 `npm run verify` 全绿。

### WX-UX-REQ-004 客户端日记面板（人物面板入口 + 按游戏日翻页）
**状态：** implemented
**描述：** 人物详情面板（`CharacterDetail`，经单击人物 → 人物卡 → 详情弹窗打开）新增「日记」标签页：打开时取当前游戏日并请求 `GET /api/diary/:id?day=当前日`；提供「前一天/后一天」翻页（范围 [1, 当前日]，越界按钮禁用）；渲染日记四节文本；样式沿用面板现有暗色内联风格（与 history/memory 标签一致，宿主为 wood-UI `PixelModal`）。
**验收：**
- WX-UX-AC-004a：组件测试（注入 loader，不走网络）：打开日记页默认请求当前日（day=2 fixture）并渲染其文本；点「前一天」后以 day=1 重新请求并渲染第 1 天文本。
- WX-UX-AC-004b：day=1 时「前一天」按钮 disabled；day=当前日时「后一天」按钮 disabled（边界断言）。
- WX-UX-AC-004c：加载失败渲染错误占位（不白屏、不吞异常：console.warn + 界面提示）。
**测试映射：** WX-UX-TEST-004（client：`DiaryView` 组件测试）
**证据要求：** client vitest 报告 + Playwright 截图（日记面板打开态）。

---

## 接缝（与并行代理的边界，本 spec 不做）
1. 快进时 LLM 会话降采样/唤醒制：由 agent-brain 侧代理实现；本 spec 的快进端点每 tick 原样调用 `simulateTick()`，不传任何降采样标志。
2. 作息层（dailyPlan 填充/plan-follow）：日记「作息完成情况」现阶段以 action_start/action_end 事件为数据源，作息层落地后自动变准，不需改端点。
3. `simulation.ts` 既有路由（/tick /day /days）未动；快进走新路由文件 `fast-forward.ts`。

## 注册说明
新路由文件需要在 `server/src/index.ts` 挂载（`/api/diary`、`/api/fastforward` 各 1 行 import + 1 行 app.use，`requireWorld` 守卫），为本 spec 唯一涉及的既有服务端文件改动（不改任何既有路由/引擎逻辑）。
