# Phase 0 证据说明（Harness 引导）

本文件记录 Phase 0 的实现方式、AC 映射与诚实标注的取舍。证据对应运行时的 git commit（见各
`<stamp>-<commit>/manifest.json` 与 `latest/manifest.json`）。当前工作树尚未提交（`gitDirty: true`）。

## 一键复现

```
npm run verify   # 离线门禁：结构校验 + 追踪链校验 + server typecheck + vitest，全绿退出码 0
npm test         # 仅跑 vitest（37 用例）
npm run make:baseline   # 重新生成 evidence/phase-0/baseline/baseline.json
```

全程离线：无需真实 LLM/图像 key、无外网（`WX_OFFLINE=1`）。

## Requirement / AC → 测试 / 证据 映射

| Requirement | AC | 测试 | 证据 |
|---|---|---|---|
| WX-HARNESS-REQ-001 工程结构与纪律 | AC-001 | `harness/validate-structure.mjs`（结构+唯一标题+追踪条目+task schema） | `2026-06-26_04-01-54-*/`、verify 各次 manifest |
| WX-HARNESS-REQ-002 测试栈+现状行为测试 | AC-002 | `test/{config-loader,time,world-state,structured-output}.test.ts`（28 用例，其中 config-loader 加载内置 `library/worlds/*`） | `latest/` |
| WX-HARNESS-REQ-003 离线 provider 替身 | AC-003 | `test/offline-deterministic.test.ts`（世界设计/对话/simulateTick 确定性 + 注入式 fetch 断言零调用） | `latest/` |
| WX-HARNESS-REQ-004 N=5 tick 基线 | AC-004 | `test/baseline.test.ts`（两次运行逐字段一致 + 回归对照 baseline.json） | `baseline/baseline.json`、`latest/` |
| WX-HARNESS-REQ-005 verify 门禁 | AC-005 | `scripts/harness/verify*.mjs`（含负向自检：缺测试的 implemented requirement 必被拦截） | `latest/manifest.json` |
| WX-SEC-REQ-001 LLM 不直接改权威状态 | AC-001 | `test/sec-audit.test.ts`（静态扫描 store 不依赖 LLM 层 + 非法移动提议被 action-executor 丢弃） | `latest/` |

## 离线确定性的实现要点

- **离线替身**：`server/src/llm/offline-provider.ts` 在 `WX_OFFLINE=1` 或缺 key 时让 `LLMClient.call`
  直接返回确定性结构化输出、绝不发 fetch；未覆盖的 taskType 走「按 zod schema 合成最小合法值」兜底。
  orchestrator 侧在 `orchestrator/src/models/llm-client.mjs` 的 `chat()` 加同样的离线分支。
- **测试引导器** `test/helpers/world-harness.ts`：
  - 在「首次 import server 模块之前」`chdir` 到 `server/`，让 config-loader 的 `CONFIGS_DIR` 找到
    `server/configs/prompts`（动态 import 实现）。
  - 为确定性 stub 全局 `Date.now`（常量）与 `Math.random`（按 seed 复位的 PRNG）——这是测量/复现层
    的替身，**不修改** server 源码里的既有逻辑（遵守「Phase 0 只读现状」）。
  - 事件 `id` 由 nanoid（crypto）生成、无法播种，故对比时剔除 `id`/`conversationId`。

## 诚实标注（非偷工）

1. **`npm run verify` 由 P0-005 落地**：P0-001 阶段因 allowedPaths 不含 `package.json`，仅用
   `node harness/validate-structure.mjs` 作 verify 雏形；正式 `npm run verify` 在 P0-005 串联（其
   allowedPaths 含 `package.json`），现已统一为门禁入口。
2. **orchestrator 离线世界设计为「降级占位」**：离线下 `chat()` 返回由消息内容哈希派生的确定性 JSON
   （`{offline:true, echoHash, ...}`），用于断言 provider 替身的确定性与零网络；它**不驱动完整世界设计
   管线**。真实「一句话造世界」需配置 `ORCHESTRATOR_API_KEY`（env 门控、不进 CI）。符合 CLAUDE.md
   「真实模型路径 env 门控、可降级、不进 CI」。
3. **基线世界使用专用 fixture**：`test/fixtures/baseline-world/` 是为离线基线量身的小型确定性世界
   （含 `config/world.json`、`config/scene.json`、`config/characters/*.json`）。仓库内
   `library/worlds/*` 快照缺少运行期所需的 per-character 配置目录，无法直接引导全引擎；config 加载本身
   仍用真实内置世界断言（见 `test/config-loader.test.ts`，满足 AC-002）。

## 红线遵守

- 未改动任何现有玩法行为；server 仅在 `src/llm/**` 新增离线分支（缺 key 不抛、不泄漏 key）。
- 离线 `verify`/测试全绿，零网络（fetch 注入断言 0 调用）。
- 未提交密钥/绝对路径；保留 upstream LICENSE。
