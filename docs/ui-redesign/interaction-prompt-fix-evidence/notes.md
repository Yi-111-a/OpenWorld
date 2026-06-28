# 互动提示 + F 对话 极小修复 — 证据

只解决两点（非新功能）：互动提示过大、F 无法发起对话。真实 dev server `:3200`。

## 追加修正（按反馈）
- 选中人物**不再加任何框/姓名牌**——只有脚下的黄色选择环（`CharacterSelectionMarker`）。删除了 `CharacterNameTag`。`selection-ring-only` 截图：未附身单击 → name tag `0` / sel-tag `0` / prompt `0`，仅黄圈（白色 Owen/Tobias/Alaric 是游戏自带的角色名标签，非本 UI）。
- `[F]` 提示改为**纯文字** `[F] 互动`（无木质键帽贴图、无框、无 panel）。`f-plain-text` 截图：附身+靠近 → prompt `1`，文本恰为 `"[F] 互动"`。

## 互动提示 → 极简键位
- `no-large-card`：单击 NPC（未附身）→ 只有选择环 + 小姓名牌（计数：name tag 1 / anchor card 0 / prompt 0）。
- `minimal-f-prompt` / `minimal-f-prompt-zoom`：附身 + 选中目标 + 在距离内 → NPC 旁只有一个极小的 `F` 键帽（`prompt count: 1`，**`prompt text: "F"`** —— 无“互动”二字、无羊皮纸/木框卡片、无 PixelPanel/大型 NineSliceFrame，仅 28×28 的 `KeyboardHint` 键帽）。
- `768-minimal-prompt`：768 下同样只有小 `F`，无大块遮挡。

## F 对话回归
- `F-dialogue-working`：按 F → `dialogue opened: true`，新 DialogueBox 正常打开。
- F 完全由统一键盘仲裁器驱动（`InteractionLayer` 的 `useGameShortcuts({onInteract: requestInteraction})`），**不依赖**提示框是否挂载，也不靠点击提示框触发（提示 `pointer-events:none`）。
- 根因修复：`requestInteraction` 原先无脑用当前 `selectedCharacterId`，若它是过期/太远的选择则直接报 `too_far`，导致“按 F 没反应”。现在按 §2.6：**选中目标仅在同图、非自己、在距离内时使用，否则回退到最近的合法 NPC**；都没有才静默报错（不崩溃）。
- 对话打开后 `[F]` 隐藏（mode=legacy_dialogue，仲裁器吞 F），不重复发请求；关闭后若仍满足条件可再次显示。

## 测试
- `InteractionPrompt`：keycap-only / 无“互动”label / 无大 panel wrapper。
- `ContextLayer`：单击不挂 CharacterAnchorCard；附身且在距离内才显示 `[F]`（文本恰为 "F"）；未附身不显示。
- `InteractionController`（无任何卡片即可工作）：选中近距离目标直接用；选中太远 → 回退最近 NPC；无目标不发请求；pending 锁不重复发。
- client 214 / root 339 / tsc·test-tsc·build 全绿。
