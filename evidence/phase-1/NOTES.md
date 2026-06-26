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

> 客户端任务 TASK-P1-004（WASD+点击+接管高亮，Playwright）与 TASK-P1-005（玩家主动对话）属
> `client/src`，将单独推进；其证据为 Playwright 截图。

证据 manifest：`evidence/phase-1/latest/manifest.json`（`WX_PHASE=phase-1 npm run verify`）。
