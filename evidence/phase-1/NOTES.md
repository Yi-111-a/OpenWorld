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

证据 manifest：`evidence/phase-1/latest/manifest.json`（`WX_PHASE=phase-1 npm run verify`）。
