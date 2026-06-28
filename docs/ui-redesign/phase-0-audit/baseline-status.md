# 重构基线状态（Phase 0）

> 真实执行结果，作为重构前后的回归对照。环境：Windows，node v24.14.1，worktree 分支 `phase-10-combat`。
> UTC 采集时刻：2026-06-27（与本次会话同日）。本阶段未改任何代码 → 基线即当前提交状态。

## 可用命令盘点
- 根 `package.json`：`test`(vitest run)、`verify`(structure+trace+typecheck×2+vitest)、`build`(无)、**无 `lint`**。
- `client/package.json`：`dev`(vite)、`build`(tsc && vite build)、`preview`(vite preview)。**无 `lint`、无 `test`、无 `typecheck`** 独立脚本。
- 无 ESLint 配置文件（`.eslintrc*` / `eslint.config.*` 均不存在）。
- 无客户端单元/组件测试文件（`client/**/*.test.ts*` = 0）。

## 命令结果

| 命令 | 实际执行 | 退出码 | 失败数 | 摘要 | 历史问题? | 后续需处理? |
|---|---|---|---|---|---|---|
| lint | （无 lint 脚本/无 eslint 配置） | N/A | — | **基线缺失**：项目无前端 lint | 是（一直没有） | Phase 1 建议引入 ESLint + 规则（禁随意颜色/inline 等） |
| typecheck（client） | `npx tsc --noEmit -p client` | **0** | 0 | 客户端类型全过 | — | 重构后保持 0 |
| typecheck（server） | `npm --prefix server run typecheck` | 0 | 0 | （verify 内，绿） | — | 不在本次范围 |
| test | `npx vitest run`（根） | **0** | 0 | **54 文件 / 339 测试全过**（server+集成+规则；**含 0 个 client 组件测试**） | — | Phase 1 起为新基础组件加测试 |
| build（client） | `cd client && npm run build`（tsc && vite build） | **0** | 0 | 构建成功 | — | 重构后保持 0 |
| verify（全门禁） | `npm run verify` | 0 | 0 | structure+trace+typecheck×2+vitest 全绿 | — | 保持 |

## 基线结论
- **类型/构建/测试三项全绿**（typecheck 0、build 0、test 0/339）——重构后必须维持。
- **两个基线缺口（历史问题，非本阶段引入）**：
  1. **无前端 lint/格式规范** → 风格不一致、inline style 泛滥无门禁。
  2. **无 client 组件测试** → UI 行为零自动化保护，重构风险全靠人工。
- Phase 1 起：引入 ESLint（至少 react-hooks/exhaustive-deps）+ 为新基础组件建 vitest + @testing-library/react 测试，把上面两个缺口补上，作为新基线。
- 不得为通过测试改业务逻辑；不得把"无 lint/无测试"伪装成通过。
