# Phase 0 UI 审计文档 —— 来源与基线说明（重要）

这 7 份文档是 **UI 重设计 Phase 0（前端审计）** 的原件副本，由本次 Phase 2 前置检查
从下述位置**原样复制**而来（原件未改动、未删除）：

- 原始路径：`.claude/worktrees/practical-herschel-4d62ce/docs/ui-redesign/*.md`
- 该 worktree 分支：`phase-10-combat`（HEAD `aead949`）
- 这些文档在原 worktree 中是**未跟踪文件（git untracked）**，从未提交，因此从未进入
  当前主 worktree（`phase-1-free-movement`）—— 这正是 Phase 1 报告「找不到 Phase 0 文档」的根因。

## ⚠️ 基线差异（Phase 2 必读）

审计文档第 1 行即声明其基线是 **`phase-10-combat`** worktree。该分支的代码比当前
`phase-1-free-movement` worktree **更靠前**（其 CLAUDE.md 标注「已完成 Phase 0–4」）。

面板差异（实测）：

| 面板 | phase-10-combat（审计基线） | phase-1-free-movement（当前/设计系统所在） |
| -- | -- | -- |
| ShopPanel / CombatPanel / NeedsHud / QuestPanel / WorldMap | **存在（17 个面板）** | **不存在（仅 12 个面板）** |

因此审计中关于 商店/战斗/需求/任务/世界地图 的描述，**在当前 worktree 尚不适用**。
Phase 2 若要把常驻 HUD 接到这些功能，需先确认目标 worktree（见 `../phase-2-preflight.md`）。

设计系统（155 资产 + 25 组件 + `/ui-preview`）目前位于 **当前 worktree**。
