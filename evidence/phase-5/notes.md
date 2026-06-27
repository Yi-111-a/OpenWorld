# Phase 5 证据 — 精美真实地图管线（设计 → 出图 → 审查重出 → 贴合）

- 分支：`phase-5-6-worldgen`（自 `phase-4-needs` @ 723f0e2 新建）
- Node：v24.14.1
- 生成 UTC：2026-06-27T03:22Z
- 离线门禁：`npm run verify` 全绿（结构 + 追踪链 + server/client typecheck + vitest 199 测试），见仓库根 `evidence/phase-0/latest`。

## 需求与状态
- **WX-GEN-REQ-001 设计层 art 指令（DeepSeek + 确定性回退 + 违禁词清洗）** — verified
- **WX-GEN-REQ-002 出图：art 指令套原版模板 → Seedream** — implemented（提示词拼装 + 无 key 跳过已离线测；真实 Seedream 出图 env 门控、不进 CI）
- **WX-GEN-REQ-003 视觉审查重出循环（Gemini，可降级，≤3）** — verified
- **WX-GEN-REQ-004 缩放贴合背景皮肤（碰撞仍来自 walkable grid）** — verified

## 实现
- `generators/map/src/art-directive.mjs`：`buildArtDirective`（在线 DeepSeek，失败/无 key 回退 `buildOfflineArtDirective` 确定性指令）+ `sanitizeDirective`（剔 `FORBIDDEN_TOKENS`）。
- `generators/map/src/skin-pipeline.mjs`：`assembleMapPrompt`（套原版 `step1-map-generation.md` 17 条硬约束）、`arkSizeForWorld`、`fitToWorldSize`、`applyBackgroundSkin`、`imageGenAvailable`/`skinSkipReason`、`skinMapImage`。
- `generators/map/src/map-review.mjs`：`reviewMapImage`（Gemini 看图 JSON，无 key/失败降级通过）+ `parseReviewVerdict`。
- `generators/map/src/bake-with-review.mjs`：出图→审查→追加 `promptAdjustments` 重出（≤3）→上限降级接受。依赖注入纯编排。
- CLI：`generators/map/src/apply-reviewed-backgrounds.mjs`（env 门控全管线）。

## 测试（见 `phase-5-tests.log`，29 例全绿）
- `test/art-directive.test.ts`：确定性逐字符一致、无违禁词、在线失败回退、脏数据清洗。
- `test/map-image-prompt.test.ts`：提示词含 art 指令 + 原版硬约束（正上方/俯视 + 无人物/无文字）；无 key/`WX_OFFLINE` 跳过；`arkSizeForWorld` 达标/16 对齐/比例一致。
- `test/bake-with-review.test.ts`：前 N-1 fail→第 N pass 恰 N 次；恒 fail→次数=max、降级 accepted=false 不抛；提示词随轮次追加 `promptAdjustments` 增长；审查抛错降级；`reviewMapImage` 无 key/抛错降级。
- `test/skin-fit.test.ts`：`fitToWorldSize` 以 `fit:fill` 缩到精确 (W,H)；`applyBackgroundSkin` 覆盖背景 + 备份 `*.procedural.png` + **walkable grid 字节完全不变**。

## 红线遵守
- LLM/视觉永不直接改权威状态（`WX-SEC-REQ-001`）：art 指令/出图/审查只产美术皮肤，碰撞/可走仍由 `05-walkable-grid.json` 决定。
- 真实出图/审查 env 门控、可降级、不进 CI、不泄漏 key/原始响应；无 key 自动回退程序化背景（`skinSkipReason`）。

## 真实出图（env 门控，手动证据）
配置仓库根 `.env`（`IMAGE_GEN_*` Seedream + `ORCHESTRATOR_*` DeepSeek + `VISION_*` Gemini）后：
`node generators/map/src/apply-reviewed-backgrounds.mjs output/worlds/<world>`。产物写 `output/`（gitignored，不入库、不入证据、不泄漏 key）。
