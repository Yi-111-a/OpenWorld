# Phase 15 证据说明

- 规格：`spec/015-phase-15-closing-loops.md`；任务：`tasks/phase-15.yaml`（P15-001~005 全部 done）。
- 执行方式：主代理（Fable 5）编写规格/任务/收口，4 个并行子代理（Opus 4.8）各负责一个 Task，
  代码路径互不相交；共享文件（追踪矩阵/status/PHASES/evidence）由主代理统一更新，避免并行写冲突。
- `npm run verify` 离线（无 key 无外网）全绿：89 test files / 654 tests / exit 0（见 verify-log.txt）。
  较 Phase 14（83 files / 624 tests）净增 6 文件 / 30 测试。
- 基线红线：`test/baseline.test.ts`（内置世界 5 tick / seed 12345）逐字段通过，**未重写基线**——
  所有新行为设计为基线场景零动作（门控关/不跨日/无攻击/无购买/提示词逐字符一致）。
- 注意：本证据生成时工作树含 Phase 11–14 的既有未提交改动（见 git-status.txt），
  gitCommit 6525867 为最近提交；manifest 中 gitDirty=true 如实记录。
- 各 Task 定向测试结果（子代理报告）：
  - P15-001：brain 定向 5 files / 28 tests 绿；全 brain 套件 + 基线 86 绿；tsc 零错误。
  - P15-002：quest 定向 6 files / 36 tests 绿；基线不受影响（simulateTick 不经 stepAiQuests）。
  - P15-003：econ/rep 定向 14 files / 96 tests 绿；simulation-engine 净增 3 行接线。
  - P15-004：gen-prompts + grid 14 files / 129 tests 绿；8 个提示词块逐字符一致 + 回退路径验证。
