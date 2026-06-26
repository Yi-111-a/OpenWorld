# 001 — Phase 0：Harness 引导（不改功能，锁定基线）

在 WorldX fork 上装上 Harness 工程纪律与离线可验证门禁，并把现有"造世界 → 起服 → 跑 tick → 客户端回放"的行为用证据锁成基线。
**本 Phase 不新增/不改变任何玩法功能**，只引入规格/任务/测试/证据/门禁与红线。决策见 ADR-0001。

**红线：** 不改变任何现有行为（造世界/模拟/回放/上帝模式/出图）；新增测试只读现状不改逻辑；
`npm run verify` 在**无真实 LLM/图像 key、无外网**下全绿（真实模型路径用 deterministic/mock 替身）；不提交密钥/绝对路径；保留 upstream LICENSE。

---

### WX-HARNESS-REQ-001 工程结构与 Requirement 纪律
**状态：** approved
**描述：** 建立 `spec/`（Requirement ID `WX-<模块>-REQ-<三位>`）、`tasks/`（每 Phase 一个 yaml，字段含 id/title/status/requirements/acceptanceCriteria/allowedPaths/forbiddenPaths/inputs/outputs/commands/evidence/dependsOn）、`docs/adr/`、`harness/requirement-traceability.json`（requirement→AC→task→test→evidence）、`harness/status.json`（currentPhase/phaseStatus/currentTask）。
**验收：**
- WX-HARNESS-AC-001：`harness/requirement-traceability.json` 与 `harness/status.json` 存在且符合各自 schema；每个 Phase 0 requirement 在 spec 有唯一标题、在 traceability 有条目；`tasks/phase-0.yaml` 通过 task schema 校验。
**测试映射：** WX-HARNESS-TEST-001
**证据要求：** verify 链校验日志。

### WX-HARNESS-REQ-002 测试栈 + 现状行为测试（不改逻辑）
**状态：** approved
**描述：** 引入 **vitest**（根 `npm test`，子包可被根纳入）。为现有核心补**行为测试**（只读现状）：config-loader 读 `config/world.json`/`scene.json` 的形状校验（zod）、`worldState.initWorldState(locations)` 后按 location 查询对象、tick 时间推进（`advanceTick`/`tickToSceneTime`）纯函数、structured-output 解析（`shared/`）。
**验收：**
- WX-HARNESS-AC-002：新增 ≥12 个 vitest 行为用例并全过；其中 ≥1 个加载内置世界 `library/worlds/*` 的 config 并断言 locations/邻接图/worldSize 结构；这些测试**不修改**任何 `server/src` 既有逻辑（仅新增 `*.test.ts`）。
**测试映射：** WX-HARNESS-TEST-002
**证据要求：** vitest 报告（≥12 passed）。

### WX-HARNESS-REQ-003 离线 provider 替身（无 key 可跑）
**状态：** approved
**描述：** 为 4 个模型角色（ORCHESTRATOR/IMAGE_GEN/VISION/SIMULATION）提供 **deterministic/mock provider 替身**：当对应 `*_API_KEY` 缺失或 `WX_OFFLINE=1` 时，LLM 客户端返回**确定性、可复现**的结构化输出（世界设计/决策/对话/审查），图像返回确定性占位图；真实路径仅在 env 配齐时启用。替身让 `verify` 与测试在 CI 离线全绿。
**验收：**
- WX-HARNESS-AC-003：设 `WX_OFFLINE=1` 时，世界设计、一次 `simulateTick`、一次对话生成均返回确定性结果（同输入逐字段一致、不发任何网络请求——以注入式 fetch 断言零调用）；缺 key 不抛、不泄漏。
**测试映射：** WX-HARNESS-TEST-003
**证据要求：** 离线确定性测试报告。

### WX-HARNESS-REQ-004 基线证据：内置世界加载 + N tick 确定性
**状态：** approved
**描述：** 用离线替身对一个内置世界执行：加载 → 初始化世界状态 → 跑 N=5 tick → 记录事件序列与角色状态快照，作为**基线证据**；之后任何改动都对照它（Phase 1/2 不得无意改变离线基线）。
**验收：**
- WX-HARNESS-AC-004：离线跑同一内置世界 + 同 seed/替身两次，N=5 tick 的事件序列与角色 `location` 快照**逐字段一致**；基线写入 `evidence/phase-0/.../baseline.json`。
**测试映射：** WX-HARNESS-TEST-004
**证据要求：** baseline.json + 重复一致性测试报告。

### WX-HARNESS-REQ-005 verify 门禁 + 红线文档
**状态：** approved
**描述：** `npm run verify`：typecheck（现有 `tsc`）+ vitest + 追踪链校验（每 implemented/verified requirement 有测试映射）+ 证据 manifest 生成/校验；离线运行。红线写入 `CLAUDE.md` 与 ADR-0001（含 `WX-SEC-REQ-001`：LLM 不直接改权威状态）。
**验收：**
- WX-HARNESS-AC-005：`npm run verify` 退出码 0、产出 `evidence/phase-0/<stamp>-<commit>/manifest.json`（含命令/退出码/UTC/commit/node 版本）；追踪链校验对缺测试的 implemented requirement 报错（以一个故意缺测试的夹具断言门禁会失败）。
**测试映射：** WX-HARNESS-TEST-005
**证据要求：** verify 运行日志 + manifest。

### WX-SEC-REQ-001 LLM 输出不直接改权威状态（贯穿全程）
**状态：** approved
**描述：** 确立并以测试固定红线：LLM（决策/对话/设计/审查）的输出只能作为**意图/候选**，权威状态（角色位置/库存/世界状态/地图归属）的变化必须经明确的服务端动作 + 校验 + 持久化路径。Phase 1/2 的移动与穿行同样遵守（玩家输入也经校验路径落库，不被 LLM 旁路）。
**验收：**
- WX-SEC-AC-001：代码审计测试——`server/src` 中不存在"LLM 客户端返回值直接写入 SQLite/权威 store"的路径（以静态扫描 + 关键流程单测断言：决策输出先经 action-executor 校验再落库）。
**测试映射：** WX-SEC-TEST-001
**证据要求：** 审计测试报告。
