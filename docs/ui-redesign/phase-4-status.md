# Phase 4 状态 — 统一 DialogueBox / 会话生命周期 / Galgame 式对话

> 关联：审计 `phase-4-audit.md`、证据 `phase-4-evidence/`、Phase 3 `phase-3-status.md`。
> 基线 `569b344` → 本阶段 6 个提交。离线门禁：client vitest **206 通过**（Phase 3 末 139 + 新增 67）、root vitest **339 通过**、`tsc --noEmit` + `tsc -p tsconfig.test.json` 0 错、`npm run build` 通过。

## 1. 对话来源
| 来源 | 路径 | 进新框？ |
|---|---|---|
| 玩家 F 主动对话 | `request_player_dialogue` → WorldScene `initiatePlayerDialogue` → `apiClient.playerDialogue` → `dialogue` 事件（2 个：turn+complete，tags 含 `player_initiated`）→ `player_dialogue_result` | **是**（player_active） |
| NPC 自主对话 | tick 回放 → `handleSimEvent` → `dialogue` 事件（无 player_initiated） | 否（仅气泡 + EventFeed） |
| 沙盒聊天 | `sandboxChat*` 独立端点，不入 `dialogue` 总线 | 否（隔离） |
| 服务端 API 返回 | `playerDialogue` 的 turns 仅 WorldScene 内消费；React 经 `dialogue` 事件拿 turns（单一来源） | — |
| Phaser 头顶气泡 | `sprite.showBubble`（同一 `dialogue` 事件触发，Phaser 侧） | 保留 |

## 2. Active vs Ambient 分类
`dialogue-adapter.classifyDialogueEvent(event, pending)`：`event.tags` 含 `"player_initiated"` **或** 匹配 pending F 请求的 (initiator,target) → `player_active`；否则 `npc_ambient`。`ACTIVE_DIALOGUE_KINDS`（player_active/story/quest_offer/quest_complete/merchant_intro/combat_intro）才进底部 DialogueBox + 对话输入态；ambient/system 不进。所有归一化集中在 `dialogue-adapter.ts`，UI 不碰原始 payload。

## 3. Session 数据模型
`dialogue-types.ts`：`DialogueSession{ id,kind,source,initiatorId,targetId,participants[],turns[],currentTurnIndex,status,options[],startedAt,gameDay/Tick,fingerprint,allTurnsReceived,context }`，`DialogueTurn/Participant/Option/Action/Context`。字段贴合真实 payload，缺失置 null，不伪造。

## 4. 唯一状态来源
`DialogueSessionProvider`（`useReducer(dialogueReducer)`）是**唯一** active session 持有者，只订阅总线。App.tsx 的 `dialogueEvents` 仅在 flag 关闭时驱动旧面板；新框启用时不再渲染旧面板且 `dialogueEvents` 封顶（slice 20）防泄漏。无第二份 dialogue history。

## 5. 去重策略
- React 端对话**单一数据源**＝ `dialogue` 总线事件（turns 不再经 API 返回值二次进入 React）。
- 同 `conversationId` 的 turn+complete → `extend` 同一 session（不新建）。
- `dialogue-fingerprint`：优先 `conversationId`（`cid:<id>`），无则由 source+参与者+game time+首句指纹派生；`DedupeCache`（cap 50、TTL 30s）防已关闭会话被重复事件重开。
- 头顶气泡消费同一事件但**不建** React session（Phaser 侧独立渲染）。

## 6. 生命周期 / 结束条件
`idle→opening→active→(awaiting_choice)→completing→closed→idle`（纯 reducer，详见 `dialogue-session-controller.ts`）。
- 进入：仅 active 类对话 open 时（ambient 不进）；Session 开 → `enterLegacyDialogue`（owns mode）。
- 结束：走完最后一句且已 `allTurnsReceived`（advance→completing）／close 按钮／Esc／`map_changed`／被控角色变更／错误。结束 → reducer completing/closed/error → Provider 在 `CLOSE_ANIM_MS`(220ms) 后 `reset` + `exitLegacyDialogue`（自动，**无需手动 Esc**）。返回 `character_selected`（保留选中）或 `exploring`（中断/无选中）。`map_changed`/控制变更 → `interrupt`（returnToExploring）。

## 7. 旧 DialoguePanel 挂载变化
feature flag `redesignedDialogueBox`（默认 true，DEV 可 localStorage `worldx.ui.redesignedDialogue.v1` 覆盖）。true：新框为 active 对话唯一主 UI，旧 `DialoguePanel` **不挂载**（App 新 HUD 分支 `{!useDialogueBox && <DialoguePanel/>}`）；ambient 不开新框。false：回退旧面板 + Phase 3 链路。旧 `DialoguePanel.tsx` 文件**保留不删**。新旧不同时挂载。

## 8. 头顶气泡保留
Phaser `WorldScene.handleDialogue → playNextDialogueTurn → sprite.showBubble` 不动。气泡与新框同源（`dialogue` 事件）不同消费端，React 端按 conversationId 保证单 session，故不重复。

## 9. portrait resolver
`utils/character-portrait.ts`（`characterPortraitSprite` + `spriteRegionStyle`，由 Phase 2 `ControlledCharacterHud` 的裁切抽取，复用不重写）+ `hooks/useDialoguePortrait`（payload portrait > characters Query > sprite 裁切 > fallback，按 id memo）。`DialoguePortrait` 用 `dialoguePortraitFrame` 包裹，sheet 缺失经 `<img>` probe 回退图标，布局不破。

## 10. Typewriter 实现
`useTypewriter`（单一 setTimeout 调度，非 RAF、非每字符 DOM 节点）；`segmentGraphemes`（`Intl.Segmenter` 可用则按 grapheme，否则 `Array.from` 按码点，emoji/代理对不切）；text 变化重启、卸载清 timer、`document.hidden` 立即完成、reduced-motion/instant 立即全显；点击/Enter 未完成→立即全显，再次→下一句。速度 `worldx.ui.dialogue.v1`（默认 normal，未做完整设置页）。

## 11. 输入优先级（统一仲裁，无第二监听）
扩展 Phase 3 `useGameShortcuts`（唯一捕获相监听）：对话态（`mode==="legacy_dialogue"` 且 box 已注册 handlers）拦截 ↑↓（选项焦点）/Enter·Space（推进/确认）/数字（选项）/Esc（关闭）；WASD + F/Q/E 一律吞掉（不移动/不再互动/不导航）。Esc 关对话**不释放附身**。flag 关闭时 box 未注册 handlers → 退回 Phase 3 解析（Esc=exitDialogue）。地图点击由对话遮罩 `pointer-events:auto` 拦截（不寻路、不关框）。

## 12. 选项 action contract
`dialogue-actions.ts`：`buildContextOptions` 只从**真实** vendor/quest context 派生（merchant→看商品/告辞；quest→接受[Phase 4 禁用]/拒绝），普通对话**无伪造选项**。`DialogueActionAdapter.buildDialogueActionExecutor`：continue/close 本地；open_shop 经 `legacyActions.openShop(npcId)` 桥接并先关对话；accept/complete-quest/attack/custom → unsupported（toast，不假成功不假关）。`isActionSupported` 控能力。

## 13. Phase 5 商店入口适配
新增 `HudLegacyActions.openShop(npcId)`（App 置 `shopNpcId` → 旧 `ShopPanel` 显示，**仅** dialogue open_shop 触发，绝非单击）。这是 Phase 5 ShopWindow 的迁移入口；本阶段不重做商店。注：当前无真实 merchant_intro 对话触发器（payload 无 vendor 元数据），故该路径就绪但未在玩法中自然出现。

## 14. Phase 6 任务入口适配
`DialogueQuestSummary`（只读，`questOfferFrame`，仅渲染真实 quest 元数据，不算/不改状态，无 accept 时只读）+ `accept_quest`/`complete_quest` 标 unsupported。完整接入留 Phase 6。

## 15. 测试结果
- 纯：`dialogue-fingerprint`（cid/派生/不撞/dedup TTL+cap）、`dialogue-adapter`（分类 + 归一）、`dialogue-session-controller`（全状态机 + 单 session + 读 helper）、`dialogue-actions`（buildContextOptions/isActionSupported）、`useTypewriter`/`segmentGraphemes`（逐字/instant/reduced/emoji/restart/cleanup）、`DialogueActionAdapter`（executor 全分支）。
- 组件：`DialogueBox`（开/关/说话人/正文/advance/auto-close/ambient 不开/backdrop pointer-events）、`DialogueOptions`、`DialogueQuestSummary`、`DialogueSessionProvider`（单 session/dedup/ambient/auto-finalize/map_changed）、`dialogue-input`（仲裁阻 WASD/F、Enter 推进、Esc 关）。
- 计 client **206**、root **339**、双 tsc 0、build 通过。

## 16. 浏览器证据（真实 dev :3200，截图见 `phase-4-evidence/`）
`hud-loaded`、`typewriter-partial`/`typewriter-complete`/`dialogue-open`（木框+头像+名牌+逐字，**0 旧面板**；精灵气泡与底部框同源）、`WASD-blocked`（对话中按 W，`__WX_CONTROL__.x` 不变）、`dialogue-close`（Esc 关闭）、`768-responsive`、`english`。日志：`player-dialogue→200`、`dialogue opened:true`、`WASD blocked:true`、`closed:true`、`legacy panel present:0`。控制台无新增错误。

## 17. 已知问题 / 限制
- 玩家对话生成需服务端 LLM 往返（数秒）；证据脚本据此放宽等待。
- merchant_intro/quest_offer/story/combat_intro 为**容器就绪**但无玩法触发器（payload 无对应元数据），Phase 5/6 接入真实触发后才出现选项/任务卡。
- story 的 Esc 跳过限制为未来增强（本阶段 player_active 默认可 Esc 关）。
- **修复**：F 互动 proximity 原读 `/api/characters` 的 x/y（位置锚定型 NPC 恒为 null）→ F 永远找不到目标；改读 `__WX_SCENE__.getCharacters()` 活体精灵坐标（语义不变），新框才能在实景中被 F 打开。

## 18. 可删除的旧 state/effects 清单（待后续清理，本阶段保留以备回退）
- `App.tsx`：`dialogueEvents`、`dismissedIds`、`onDialogue` 监听、timeline 切换里清 dialogue 的分支 —— 新框启用后仅服务回退旧 `DialoguePanel`；旧面板彻底移除后可删。
- `panels/DialoguePanel.tsx` —— flag 永久 true 且确认无回退需求后可删。
- `InteractionController` 里 `enterLegacyDialogue` 调用（已 flag 门控）——旧框删除后可一并去掉该分支。

## 19. 给后续阶段的接口
- 触发：`request_player_dialogue {initiatorId,targetId}`、`player_dialogue_result {ok,targetId,error?}`；turns 经 `dialogue` 事件。
- 容器：以 `DialogueSession.context.{vendorId,questId,combatTargetId,returnMode}` + `kind` 驱动 merchant/quest/story；`buildContextOptions` + `DialogueActionAdapter` 已就绪。
- 商店：`legacyActions.openShop`。任务：`DialogueQuestSummary` + accept/complete contract。
