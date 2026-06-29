# Phase 1 证据说明（自由移动 / 附身任意角色）

进行中。每个 Task 走 DoD：Requirement → 最小实现 → 行为测试 → 更新追踪 → 证据 → `npm run verify` 绿。

## TASK-P1-001 — 接管/释放任意角色（WX-MOVE-REQ-001 / AC-001）

- **实现**：
  - `server/src/core/control-manager.ts`：`controlCharacter` / `releaseCharacter` / `getControlState`
    （MVP 同一时刻最多一个被控角色；接管前 `clearAllControlled` 复位）。校验角色存在，
    非法 id 抛 `CharacterNotFoundError`。
  - `server/src/store/character-state-store.ts`：`controlled_by` 列幂等补列（`ensureControlColumn`，
    与 db.ts 既有 ALTER 同模式；正式像素坐标迁移在 TASK-P1-002 落 db.ts）+
    `setControlledBy/getControlledBy/clearAllControlled/listControlledCharacterIds`。
  - `server/src/api/routes/control.ts`：`POST /api/control`、`POST /api/release`、`GET /api/state`，
    挂载于 `server/src/index.ts`（`app.use("/api", requireWorld, controlRoutes)`）。
  - `server/src/api/routes/characters.ts`：`GET /api/characters` 列表附加 `controlledBy`（供 UI）。
- **测试** `test/control.test.ts`（WX-MOVE-TEST-001，supertest 真实 HTTP 往返，5 用例）：
  control 后 `controlledBy=player` 且 `GET /api/state` 反映；release 清空；MVP 单控复位前者；
  非法 id → 404 且状态不变；缺 id → 400。
- **AC-001 满足**：control 后 controlled_by 非空且 state 标记被控；release 清空；非法 id 结构化 4xx
  且不改状态。✓
- **接管高亮 Playwright 截图**：属客户端，留待 TASK-P1-004（UI WASD/点击移动 + 接管高亮）。
- **allowedPaths 说明**：本 Task 需在 `server/src/index.ts` 挂载路由，已把它加入
  TASK-P1-001 的 allowedPaths（route 挂载是端点落地的必要步骤）。
- **红线**：接管/释放只经 control-manager 校验路径改 `controlled_by`，不被 LLM 旁路（WX-SEC-REQ-001）；
  未触碰 generators/orchestrator；离线 `verify` 全绿。

## TASK-P1-002 — 像素坐标 + controlled_by 持久化 + move-self 校验落库（WX-MOVE-REQ-004 / WX-SEC-REQ-001）

- **实现**：
  - `server/src/store/db.ts` `runMigrations`：幂等补 `character_states.controlled_by / x / y` 列
    （与既有 ALTER 同模式；旧库缺列即补默认 NULL，向后兼容）。
  - `server/src/store/character-state-store.ts`：`setCharacterPosition / getCharacterPosition`。
  - `server/src/api/walkability.ts`：`isPixelWalkable(x,y,worldSize)` —— 复用世界
    `map/05-walkable-grid.json`（grid 值 1=可走）+ 整数 + 边界校验；无网格则仅边界约束。
  - `server/src/api/routes/move-self.ts`：`POST /api/move-self`，校验链 角色存在(404) → 被控(409) →
    整数(400) → walkable+边界(422，保留上个合法坐标) → 落库。挂载于 `index.ts`。
- **测试** `test/move-self.test.ts`（WX-MOVE-TEST-004，supertest，6 用例）：未接管 409；可走坐标落库；
  阻挡 422 保留旧坐标；越界 422；非整数 400；**关库再开库（模拟重启）后坐标 ±0 恢复**（文件型 SQLite）。
  测试夹具新增 `test/fixtures/baseline-world/map/05-walkable-grid.json`（100×75，含阻挡块）。
- **AC-004 满足**：move 后 x/y 为校验过的可走坐标；重启后同坐标；非法坐标被拒绝且保留上个合法值。✓
- **WX-SEC-REQ-001**：玩家位置输入经服务端 walkable/边界校验后才落库，不被旁路。✓
- **迁移路径说明**：未引入独立 migrations/ 框架；沿用 upstream 在 `db.ts runMigrations` 内幂等 ALTER 的既有模式。
- **allowedPaths 说明**：本 Task 在 `server/src/index.ts` 挂载 move-self 路由，已纳入其 allowedPaths。

## TASK-P1-003 — 被控角色排除出 AI；其余照常（WX-MOVE-REQ-003 / WX-MOVE-REQ-005）

- **实现** `server/src/simulation/simulation-engine.ts`：
  - 每 tick 读一次权威被控集合 `controlledIds = new Set(listControlledCharacterIds())`。
  - decisionEligible 循环 `continue` 跳过被控角色（不 prepare、不决策、不 executeAction）。
  - `canStartDialogue` 拒绝以被控角色为对话对象（其状态不被 tick 改动）。
- **测试** `test/sim-control-coexist.test.ts`（WX-MOVE-TEST-003/005，离线全引擎）：
  控制 laozhang → 一个 tick 内 laozhang 不在 action（action_start/movement/dialogue）actor 集合、
  其 location 与像素坐标 P 不变；xiaoli 照常产生 AI 动作；release 后下一 tick laozhang 重新有 AI 动作、
  坐标仍为 P（不瞬移）。harness 扩展暴露 controlManager/charStore（与引擎同一模块图）。
- **AC-003 满足**：被控 X 不在 intent/action 集、location/position 不变；他者在场。✓
- **AC-005 满足**：release 后 X 复入决策、起始坐标==P。✓
- **基线不变**：被控集合为空时引擎行为与改动前逐字段一致（Phase 0 baseline 回归通过）。
- **allowedPaths 说明**：测试复用并扩展 `test/helpers/world-harness.ts`，已把 `test/**` 纳入本 Task allowedPaths。

## TASK-P1-004 — 客户端 WASD + 点击寻路 + 接管高亮（WX-MOVE-REQ-002，状态 implemented）

- **实现**：
  - `client/src/systems/player-movement.ts`：**纯逻辑**（WASD→归一化位移→墙体滑动→碰撞/边界钳制），无 Phaser 依赖。
  - `client/src/systems/PlayerController.ts`：Phaser 集成 —— WASD/方向键实时移动、点击地面寻路（复用 PathfindingManager）、
    Esc 释放、move-self 节流同步；接管/释放调 `/api/control`、`/api/release`、`/api/move-self`；
    暴露只读 `window.__WX_CONTROL__` 供 e2e 断言。
  - `client/src/objects/CharacterSprite.ts`：`setControlHighlight` 脚下发光选中环（接管高亮）。
  - `client/src/ui/panels/ControlHud.tsx`：接管按钮 + 控制提示 + 释放按钮（经 EventBus 与场景通信）。
  - `WorldScene.ts` 装配 PlayerController 并在 update() 驱动；`api-client.ts` 增 control/release/getControlState/moveSelf。
- **离线测试** `test/player-movement.test.ts`（WX-MOVE-TEST-002，7 用例）：撞墙不进入阻挡格、越界钳制、
  贴墙滑动、按住右键 ~600ms 多帧累积 x 增加 ≥24px 且每个落点可走 —— 覆盖 AC-002 的碰撞/边界/推进语义。
- **静态验证**：`tsc --noEmit -p client` 纳入 `npm run verify` 门禁（客户端整体编译通过）。
- **Playwright 脚手架**：`playwright.config.ts` + `e2e/free-movement.spec.ts`（env 门控 `WX_E2E=1`，`npm run test:e2e`），
  断言「接管→按住 ArrowRight→`__WX_CONTROL__.x` 增大→截图→Esc 释放」。
- **⚠️ 环境阻塞（诚实标注）**：AC-002 要求的 **Playwright 实跑截图无法在本离线环境产出** ——
  需要一个完整可玩世界（含 AI 生成的 `map/06-final.tmj` 碰撞层 + 背景 + 角色精灵图集）与浏览器；
  仓库内 `library/worlds/*` 快照缺运行期资源、fixture 缺地图资产，且 CLAUDE.md §4 禁止伪造截图。
  因此本 Task 标 `in_progress`、REQ-002 标 `implemented`（逻辑已离线验证 + 客户端编译通过），
  **实跑截图作为后续在可玩世界 + 浏览器下执行的子项**（见 spawn 的后续任务）。
- **allowedPaths 说明**：含 e2e/、test/（离线逻辑测试）、package.json（test:e2e 脚本）、scripts/harness（门禁加 client typecheck）。

## TASK-P1-005 — 玩家主动对话（既有对话执行路径落库，WX-MOVE-REQ-006）

- **实现**：
  - `server/src/api/player-dialogue-runner.ts`：`runPlayerDialogue` 复用 **既有 DialogueGenerator**
    产生一轮发话 + 收尾；收尾经 memoryManager 写双方对话记忆，事件经 `eventStore.appendEvents` 落库。
    LLM 输出（台词）经 DialogueGenerator/schema，不直写库（守 WX-SEC-REQ-001）。
  - `server/src/api/routes/player-dialogue.ts`：`POST /api/player-dialogue { characterId, targetId }`，
    校验存在/不同/仅被控角色可发起（409）；挂载于 index.ts。
  - 客户端：`api-client.playerDialogue`；`WorldScene` 受控时点击另一角色 → 发起对话并把返回事件喂入既有播放（气泡）。
- **离线测试** `test/player-dialogue.test.ts`（WX-MOVE-TEST-006）：接管 laozhang → 对 xiaoli 发起对话 →
  返回轮次 + 对话事件入库（eventStore 计数增加）+ 双方 conversation 记忆入库 + 零网络。**流程断言覆盖 AC-006**。
- **AC-006 满足**：被控角色对邻近角色一次对话往返成功、记录入库、经既有对话执行路径（非 LLM 直写）。✓
  （AC-006 的「非 LLM 直写」要求以流程断言验证，已离线覆盖；Playwright 气泡截图为补充证据，见 e2e/player-dialogue.spec.ts，env 门控。）

## TASK-P1-006 / P1-007 — 玩家自由多轮对话（NPC 先开口 + 输入框无限来回 + 结束收尾，WX-MOVE-REQ-007）

把玩家主动对话从「AI 生成一句开场即收尾」升级为**真·多轮聊天**。状态 `implemented`（离线全绿，
浏览器实跑截图 env 门控、见未决项）。

- **服务端（TASK-P1-006，WX-MOVE-AC-007）**：
  - `server/src/services/player-dialogue-sessions.ts`（新）：进程内 `Map<conversationId, DialogueSession>`
    + `lastTouchedAt` + 惰性 TTL（10 分钟）。`create/get/touch/delete/clearAll/sweepExpired/activeSessionCount`，
    所有 TTL 函数接受显式 `now`（确定性、不依赖真实挂钟，守领域计时红线）。
  - `server/src/api/player-dialogue-runner.ts`：重构为 `startPlayerDialogue`（建会话 + 目标 NPC 开场轮，
    `nextSpeaker=target`，不收尾）/ `sayInPlayerDialogue`（追加**玩家原文轮** + NPC 回话轮，turn 索引相对
    开场连续递增，`touch` 会话；过期→`dialogue_expired`、空串/非参与者→`bad_request`）/ `endPlayerDialogue`
    （既有 `finalizeDialogueSession` 写双方记忆 + 落 complete 事件 + 删会话，**幂等**）。保留 `runPlayerDialogue`
    兼容旧单次往返（start→end）。对话事件 `actorId` 固定为发起者、逐轮真正说话者在 `data.turns[].speaker`，
    带 `player_initiated` 标签满足 talk 任务。
  - `server/src/api/routes/player-dialogue.ts`：`POST /api/player-dialogue`（start）、`/say`、`/end`，
    被控守门（WX-SEC-REQ-001）；`/say` 校验失败回 `409 dialogue_expired` / `400 bad_request`，`/end` 幂等。
  - `server/src/services/app-context.ts`：`switchWorld` 调 `clearAllSessions()`（换世界不残留）。
  - **测试**：`test/player-dialogue-sessions.test.ts`（8 例：create/get/TTL/touch/delete/clearAll/sweep）、
    `test/player-dialogue-multiturn.test.ts`（6 例：start 不写记忆 + 事件入库 + player_initiated；say 原文轮 +
    NPC 轮 + 索引连续 + touch；玩家原文逐字入库；end finalize 写双方记忆 + complete 事件 + 删会话 + 幂等；
    过期/空串/非参与者/clearAll 报错；runPlayerDialogue 兼容）。全程**零网络**（离线替身）。
  - **WX-SEC-REQ-001**：LLM 只产台词候选；权威写入仍走事件 + 记忆 + schema 校验路径。✓

- **客户端（TASK-P1-007，WX-MOVE-AC-008）**：
  - `client/src/ui/components/dialogue/DialogueComposer.tsx` + `.css`（新）：羊皮纸+木色**纯 CSS**输入框
    （不引用任何图片帧）；Enter 发送 / Shift+Enter 换行；发送中禁用 + 「对方在想…」；回话到达后清空 + 重新聚焦。
    `data-testid`：`dialogue-composer/-input/-send/-end`。
  - `client/src/scenes/WorldScene.ts`：WorldScene 为唯一对话 API 执行者——订阅 `player_dialogue_say/-_end`
    → 调 api-client → 把返回 turns 转 dialogue 事件流式追加；end 后回发 `player_dialogue_closed`，say 失败回
    `player_dialogue_result{ok:false,code}`。
  - `client/src/ui/services/api-client.ts`：`playerDialogueSay/playerDialogueEnd`（buy/sell 风格，不抛、结构化 code）。
  - `client/src/ui/dialogue/DialogueSessionProvider.tsx`：`player_active` 视为**交互会话**——成功 start/say 结果**不**自动收尾
    （去掉 `markAllReceived` 自动收束）；暴露 `say()/end()`；`end/close` 经 `endInteractive`（发 `player_dialogue_end`
    + 本地立即收尾解冻，`player_dialogue_closed` 为幂等安全网）；`dialogue_expired` → toast + 关闭；控角色变更/换图 → 收尾。
  - `client/src/ui/components/dialogue/DialogueBox.tsx`：交互会话显示**最新一轮** + 托管 Composer（隐藏 VN 关闭按钮），
    `primaryAction` 对交互不推进。
  - `client/src/ui/input/useGameShortcuts.ts`：扩展既有唯一仲裁——**输入框聚焦时首次 Esc=失焦**（capture 阶段拦下），
    再次（浏览态）Esc → `requestClose` → `end()`；不新增第二个全局监听。
  - i18n：`ui.dialogue.placeholder/send/end/thinking/expired`（zh/en）。
  - **测试**：`DialogueComposer.test.tsx`（4 例：渲染/Enter 发送+禁用+回话清空/Shift+Enter 不发/空串忽略）、
    `DialogueSessionProvider.test.tsx`（+5 例：start 不自动收尾、say 总线、回话追加、end 解冻、dialogue_expired 关闭）、
    `dialogue-input.test.tsx`（重写：WASD/F 拦截、二段 Esc、Enter 不推进）、`DialogueBox.test.tsx`（重写为交互态）。
  - 客户端 335 测试全绿；`tsc --noEmit`（prod）+ `tsc -p tsconfig.test.json` 通过。

- **离线证据**：`WX_PHASE=phase-1 npm run verify` 全绿——`evidence/phase-1/latest/`（56 文件 / 353 根测试，
  structure/trace-links/typecheck-server/typecheck-client/tests 五步 exitCode 0）。当前工作树 `gitDirty=true`
  （改动尚未提交）；按 DoD「证据对应当前 commit」，提交后重跑 verify 即可把 WX-MOVE-REQ-007 由 `implemented`
  晋级 `verified`。Playwright 实跑（走到 NPC 按 F → 打字 → 回话 → 结束）env 门控、不进 CI（见未决项）。

## 未决项（env-blocked，已 spawn 后续任务）

P1-004/P1-005 的 **Playwright 实跑截图** 需要：可玩世界（AI 生成的 `map/06-final.tmj` 碰撞层 + 背景 +
角色精灵图集）+ 浏览器。本离线仓库状态无此资产，CLAUDE.md §4 禁止伪造截图。
功能逻辑与服务端流程已分别由 `test/player-movement.test.ts`、`test/player-dialogue.test.ts`、
`test/control.test.ts`、`test/move-self.test.ts`、`test/sim-control-coexist.test.ts` 离线覆盖，
客户端整体 `tsc` 通过。`e2e/*.spec.ts`（WX_E2E=1）可在具备可玩世界与浏览器时实跑产出截图。

证据 manifest：`evidence/phase-1/latest/manifest.json`（`WX_PHASE=phase-1 npm run verify`）。
