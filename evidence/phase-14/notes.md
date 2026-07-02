# Phase 14 证据 — 自由智能体大脑（Free Agent Brain）

需求：WX-BRAIN-REQ-001..006（+ WX-SEC-REQ-001 红线）。规格 spec/014；决策 ADR-0014；任务 tasks/phase-14.yaml。
移植 a16z AI Town（MIT）"大脑"（决策/对话/记忆/反思），不移植 Convex/PixiJS；`WX_AGENT_BRAIN` 默认关。

## 运行环境（真实执行）
- 命令：`WX_OFFLINE=1 WX_PHASE=phase-14 npm run verify`（离线、无 LLM key、门控默认关）
- 附加：`WX_OFFLINE=1 npx vitest run test/brain-{decision,conversation,memory,bridge,sim}.test.ts`
- 附加：`WX_OFFLINE=1 npx vitest run`（全量）
- cwd：`WorldX`
- UTC：2026-07-01（见各 manifest `utc` 字段）
- git commit：`6525867e6a48f230c26262446b1222b1f962804b`（short `6525867`），工作树 dirty（见 git-status.txt）
- node：v24.14.1 / npm：11.11.0

## 结果总览
| 项 | 结果 |
|---|---|
| brain 5 套件（decision/conversation/memory/bridge/sim） | **75 tests / 5 files 全绿**（brain-tests.txt, exit 0） |
| 全量离线 vitest | **622 tests / 82 files 全绿**（full-suite.txt, exit 0） |
| gate-OFF 基线逐字节（baseline/offline-deterministic/sim-control-coexist/needs-ai-sim） | **10 tests 全绿**（gate-off-baseline.txt, exit 0） |
| trace-links 校验（含负向自检） | **OK** |
| traceability schema 校验（validate-structure 对 requirement-traceability.json 部分） | **0 失败** |
| `npm run verify` 总体 | **FAILED (exit 1)** —— 唯一失败步骤 = structure，全部 816 失败均在 `tasks/phase-14.yaml`（schema 违规），详见根因 |

## 根因（verify FAILED 分类：spec/task-file，非实现缺陷）
`node scripts/harness/verify.mjs` 在第 1 步 `structure`（`harness/validate-structure.mjs`）fail-fast 退出 1，报 816 个问题，**全部集中在 `tasks/phase-14.yaml`**。该文件由 Wave-1/2/3 以非规范风格编写，违反 `harness/schemas/task.schema.json`：

1. task id 用 `TASK-BRAIN-001..007`，schema 要求 `^TASK-P\d+-\d{3}$`（应为 `TASK-P14-001..007`，对照已通过的 `tasks/phase-13.yaml`）。
2. `status: in-progress` 不在枚举 `[pending, in_progress, blocked, done]`（连字符应为下划线 `in_progress`）。
3. 含未声明字段 `owner`（schema `additionalProperties:false`）。
4. `forbiddenPaths` 写成块序列（`- "..."` 多行），受限 YAML 解析器（validate-structure 内置、仅支持 flow 数组 `[a, b]`）读成字符串 → 报"期望 array 实际 string"，并连带把后续行误读为下一个任务对象（产生大量级联缺字段错误）。
5. SA-9 任务（`TASK-BRAIN-007`）缺 `commands`/`evidence`/`dependsOn` 等必填字段。

**分类：spec/task-file 缺陷（Wave-2/3 任务文件编写问题），非实现代码缺陷。** 大脑实现与测试本身全绿。

**为何未由 SA-9 修复**：`tasks/**` 在 SA-9（TASK-BRAIN-007）的 `forbiddenPaths` 内（allowedPaths 仅 `evidence/**` + `harness/requirement-traceability.json` + `harness/status.json`）。修复 `tasks/phase-14.yaml` 属"Wave-2/3 任务文件修订"，SA-9 不越权、不 paper-over。已在 `harness/status.json` 记 `BLOCKER-P14-001` 并回报上层。

**SA-9 在职权内已修复的部分**：`harness/requirement-traceability.json` 的 6 条 BRAIN 条目（原 `status:"in-progress"` 违枚举 + `tasks:["TASK-BRAIN-*"]` 违 id pattern）已改为 `status:"verified"` + `tasks:["TASK-P14-*"]` + 非空 evidence。修复后 validate-structure 对 traceability 的失败从 12 → 0，剩余 816 全部为 `tasks/phase-14.yaml`。

## gate-OFF vs gate-ON 行为对照
- **门控关（默认，`WX_AGENT_BRAIN` 未设）**：`stepAiBrain` 早返回零动作。内置基线世界跑 tick 的事件序列与角色快照与既有 `baseline.json` **逐字节一致** —— 由 `test/baseline.test.ts` + `test/offline-deterministic.test.ts` + `test/sim-control-coexist.test.ts` + `test/needs-ai-sim.test.ts`（gate-off-baseline.txt，10 tests 全绿）证实。
- **门控开（`WX_AGENT_BRAIN=1`，测内复位）**：非被控 NPC 产生自由游走（位置变化）与/或自主对话（`dialogue` 事件），双方对话结束写记忆；needs/combat 仍走既有确定性 step（并存）；被控角色权威位置不被改动 —— 由 `test/brain-sim.test.ts`（brain-tests.txt 内，含 `WX_AGENT_BRAIN=1` 分支断言）证实。

## UI / Playwright（§4）
**本 Phase 无客户端改动。** REQ-006 为事件向后兼容（大脑事件复用既有 `SimEventType`，新增字段附加可选），`server/src/agent-brain/**` 不引用/不修改 `client/**`。因此**不需要 Playwright 截图**（无新 UI 可截；§4 的截图要求针对"UI 功能"）。
注：工作树中 `client/index.html`、`client/src/scenes/WorldScene.ts` 的 `M` 状态是本分支**开局快照即已存在**的改动（早于本 Phase），按 SA-9 指令**不归因本工作、不还原**，仅如实记录于 git-status.txt。

## REQ-006 测试映射说明（caveat）
spec/014 将 WX-BRAIN-TEST-006 映射到 `test/brain-event-compat.test.ts`，但该独立文件**未被 Wave-2/3 创建**。其验收行为（大脑步产出事件 `type` 集合 ⊆ 现有 `SimEventType` union、无破坏性新字段）实际由 `test/brain-bridge.test.ts:277`（"every emitted brain event type is a member of the existing SimEventType union"）断言覆盖并通过。故 traceability 中 REQ-006 的 `tests` 指向 `WX-BRAIN-TEST-004`（brain-bridge，真实存在且断言该行为）。此为 caveat，非缺陷（行为已被测试证实），但若上层要求"每 REQ 一独立测试文件"，需 Wave-2/3 补 `brain-event-compat.test.ts`。

## 红线遵守（抽验）
- WX-SEC-REQ-001：大脑只出 AgentIntent，桥接层非法意图 no-op（无状态变化/无事件/不抛）—— `test/brain-bridge.test.ts` 非法矩阵断言。
- R2 门控关基线逐字节不变 —— gate-off-baseline.txt。
- R3 离线全绿 —— full-suite.txt 622/622（无 key 无外网）。
- R4 embedding 不进确定性快照 —— `test/brain-memory.test.ts` 降级路径不含向量断言。

## 工作树状态
见 git-status.txt（83 条）。Phase 14 全部产物（`server/src/agent-brain/`、`test/brain-*.test.ts`、`spec/014`、`docs/adr/ADR-0014`、`tasks/phase-14.yaml`、`evidence/phase-14/`）均为未跟踪 `??`。多个 Phase 0/11/12/13 遗留改动与本工作无关，如实记录不还原。
