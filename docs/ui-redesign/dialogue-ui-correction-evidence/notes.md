# Phase 3/4 视觉纠正 — 证据说明

针对已完成的人物选择 UI 与 DialogueBox 的纯视觉/布局纠正（非新功能）。真实 dev server `:3200` 截图。

## 人物选择
- `character-selected-minimal`：单击 NPC（未附身）→ 只有选择环 + 小型姓名牌；**无**大型 CharacterAnchorCard（脚本计数：name tag 1 / anchor card 0 / F prompt 0）。地图主体不再被遮挡。
- `nearby-F-prompt`：附身 + 选中目标 + 进入互动距离 → NPC 旁出现极小的 `[F] 互动`（计数 1）。未附身或太远时不显示。

## DialogueBox
- `short-dialogue` / `no-empty-option-row`：木质对话框不再横跨全屏（`min(980px, 100vw-64px)`）；头像在左、姓名牌在头像**下方**、正文在纯羊皮纸面板；短句紧凑、**无底部空槽**、**无右上角 ×**（关闭为底部小文字按钮，另可 Enter/Space/点击/Esc）。`legacy panels: 0`。
- `1024-dialogue` / `768-dialogue`：响应式，无水平溢出；768 下单列、头像列收窄。
- `English-long-text`：英文长台词自动换行，不压木框。

## 已知限制
- `dialogue-with-options` 未提供实景截图：商人/任务对话在当前玩法中无触发器（payload 无 vendor/quest 元数据），选项布局由 `DialogueOptions` 组件测试 + CSS 覆盖。条件挂载已确保无选项时选项区域完全不在 DOM。

## 关键改动
- `ContextLayer`：单击只挂 `CharacterSelectionMarker` + `CharacterNameTag`（+ 距离满足时 `InteractionPrompt`）；不再挂 `CharacterAnchorCard`（文件保留）。详情入口移出浮签（`CharacterProfileAdapter` 仍按 mode 挂载，程序能力保留）。
- `DialogueBox`：外框由复合 `dialogueFrame` 改为纯 `panelLargeHorizontal`；grid `128px + 1fr`；姓名牌移到头像列；移除 × 改底部小文字关闭；选项条件挂载、`continue` 在正文右下。
- 输入仲裁未改动（WASD/F/Esc 行为回归通过现有测试）。
