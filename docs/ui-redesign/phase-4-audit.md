# Phase 4 审计 — 对话数据流 / DialogueSession / 统一 DialogueBox

> 实现前核对**真实代码**（不依赖旧文档猜测）。基线 commit `569b344` · UTC `2026-06-28T07:57:02Z`
> 关联：Phase 3 审计/状态（`phase-3-audit.md` / `phase-3-status.md`）、`phase-3-interaction-layer` 记忆。

---

## 0. 结论速览

| 主题 | 真实现状 |
|---|---|
| 玩家主动对话 | `request_player_dialogue` → `WorldScene.initiatePlayerDialogue` → `apiClient.playerDialogue` → 把 `result.events` 喂 `handleSimEvent`（产气泡 + emit `dialogue`）→ emit `player_dialogue_result {ok,targetId,error?}` |
| 玩家对话事件 | **2 个 `dialogue` 事件**：`phase:"turn"`（1 轮）+ `phase:"complete"`（`result.turns` 全量，`isFinal:true`），同 `conversationId`，**`tags` 含 `"player_initiated"`** |
| NPC 自主对话 | tick 回放 → `PlaybackController` event → `handleSimEvent` case `"dialogue"` → emit `dialogue`（多 tick 增量 turn + complete），**无 `player_initiated` 标签** |
| 区分玩家 vs 环境 | `event.tags?.includes("player_initiated")`（运行时存在；客户端类型未声明）+ F 请求 token 关联（更稳） |
| 对话结束信号 | **已存在**：`dialogue` 的 `phase:"complete"`/`isFinal:true`，且 `player_dialogue_result {ok}`。→ **无需新增 event**（任务的 `player_dialogue_closed` 非必要） |
| 沙盒聊天 | 独立端点 `sandboxChatStart/Send/Close`，**不**走 `dialogue` 总线 → 与 DialogueBox 无关 |
| 地图头顶气泡 | `WorldScene.handleDialogue → playNextDialogueTurn → sprite.showBubble`（由同一 `dialogue` 事件触发，Phaser 侧）。React 不产气泡 |
| 旧 DialoguePanel | `panels/DialoguePanel.tsx`，props `{events, ticksPerScene, onDismiss}`；由 `App.dialogueEvents`（**未封顶**累积）驱动；按 `conversationId` 去重 + `dismissedIds` 过滤 |
| 对话期间输入 | Phaser 仍接受 WASD/点击寻路；Phase 3 仲裁器在 `legacy_dialogue` 态会 block F，但 **WASD/点击寻路当前未在对话态阻止**（Phase 4 要补） |
| portrait 来源 | `PortraitFrame`（Phase 1 primitive，纯 CSS 裁剪 sprite 区域，无 Canvas）+ `ControlledCharacterHud.portraitSprite(id)`（front-idle 帧窗口）。**复用，不重写** |

---

## 1. 六条数据流

**(1) 玩家 F 主动对话**
```
F → InteractionController.requestInteraction → emit request_player_dialogue {initiatorId,targetId}
  → WorldScene.initiatePlayerDialogue → await apiClient.playerDialogue(i,t)
       runPlayerDialogue（server）→ 2 events: {phase:turn} + {phase:complete}, tags[...,"player_initiated"]
  → for ev of result.events: handleSimEvent(ev)
       case dialogue: handleDialogue → setDialogueActionState + sprite.showBubble（气泡）+ emit "dialogue"(ev)
  → emit player_dialogue_result {ok:true,targetId}   // 失败则 {ok:false,error}
React 侧：App.onDialogue → dialogueEvents.push(ev)（旧 Panel）；InteractionController.onResult → 解锁(+Phase3 enterLegacyDialogue)
```
分类 = **player_active**（底部 DialogueBox）。

**(2) NPC 自主对话**
```
server tick → EventQueue → PlaybackController emit "event" → WorldScene.handleSimEvent
  case dialogue（多 tick：phase turn 增量 / 末 complete，无 player_initiated）
  → sprite.showBubble（气泡）+ emit "dialogue"(ev) → App.dialogueEvents（旧 Panel 底部 tab）
```
分类 = **npc_ambient**（仅气泡 + EventFeed，**不**开 DialogueBox）。

**(3) 沙盒聊天** — `SandboxChatPanel` 经 `apiClient.sandboxChat*` 独立端点，**不**入 `dialogue` 总线。与 DialogueBox 隔离。

**(4) 服务端 API 返回** — `apiClient.playerDialogue` 返回 `{ok,conversationId,turns:[{speaker,content}],memoriesGenerated,events}`。**turns 只在 WorldScene 内消费**（喂 handleSimEvent），React 经 `dialogue` 事件拿 turns（单一来源，不另调 API）。

**(5) Phaser 人物气泡** — `sprite.showBubble`（`handleDialogue`/`playNextDialogueTurn`）。由 `dialogue` 事件触发。**保留**（Phase 4 不动）。气泡 ≠ React 展示。

**(6) React 对话面板** — 旧 `DialoguePanel`（底部居中，tab 多会话）。Phase 4：feature flag `redesignedDialogueBox` 为 true 时**不挂载**，由新 `DialogueBox` 接管 **player_active/story/quest/merchant**；ambient 不进新框。

## 2. 真实 Payload（逐字）
- `request_player_dialogue`：`{ initiatorId: string, targetId: string }`（React→Phaser，Phase 3 加）。
- `player_dialogue_result`：`{ ok: boolean, targetId: string, error?: string }`（Phaser→React，Phase 3 加）。**不含 turns**。
- `dialogue`（Phaser→React）：`SimulationEvent`，`data: DialogueEventData = { conversationId, phase:"turn"|"complete", turns:{speaker,content,innerMonologue?}[], turnIndexStart, isFinal, participants:string[], memoriesGenerated?, endReason? }`；运行时 `event.tags?: string[]`（玩家含 `"player_initiated"`；客户端 `SimulationEvent` 类型未声明 tags → 适配器用 `(e as {tags?:string[]}).tags`）。
- `apiClient.playerDialogue(characterId,targetId)` → `{ ok, conversationId, turns, memoriesGenerated, events }`。

## 3. App.tsx 对话相关 state（真实）
- `dialogueEvents: SimulationEvent[]`（`onDialogue` push，**未 slice 封顶** → flag true 后若仍累积会无界增长，需处理）。
- `dismissedIds: Set<string>`（按 conversationId 关闭）。
- timeline 切换的 effect 会清空 `dialogueEvents`/`dismissedIds`。
- DialoguePanel 在新旧两分支都渲染，props 同。

## 4. 头顶气泡是否再致 React 展示
- 不会。气泡是 Phaser GameObject（`sprite.showBubble`），与 React DOM 无关。React 展示走 `dialogue` 总线事件。两者**同源不同消费端**（去重只需保证 React 端不重复建 Session）。

## 5. 对话期间输入现状
- Phaser：WASD（`PlayerController.update` 每帧读 `isDown`）+ 点击地面寻路（`PlayerController` pointerdown）**对话时仍生效**（Phaser 不知道 React 在对话）。
- Phase 3 仲裁器：`legacy_dialogue` 态 → F 被 IGNORE（不重发）；Esc → exitDialogue。但 **WASD / 点击寻路当前未在对话态被 React 阻止**。
- Phase 4 要：对话态 React 捕获相阻断 WASD（沿用 Phase 3 移动键守卫思路：对话态对移动键 `stopImmediatePropagation`）；点击地面寻路用对话框遮罩/拦截层挡住 canvas 指针。

## 6. Enter/Space/Esc 监听现状
- Esc：Phase 3 `useGameShortcuts`（捕获相）+ 各覆盖层 `useOnEscape`。
- Enter/Space：**当前无全局监听**（旧 DialoguePanel 无键盘推进）。Phase 4 在**同一** `useGameShortcuts` 仲裁器加 dialogue handler（Enter/Space 推进、数字键选项），**不新建第二个 arbiter**。

## 7. ID / 多轮 / 字段
- 稳定 ID：`conversationId`（session.id，`generateId()`）。事件有 `id`。→ 用 `conversationId` 作 Session 主键，无需指纹兜底（但仍实现指纹用于无 ID 的极端兜底）。
- 多轮：`turns[]`（玩家对话通常 1–2 轮：generateNextTurn + finalize）。complete 事件携全量 turns。
- 含字段：initiator/target（`actorId`/`targetId` + `participants`）、speaker（`turn.speaker`）、innerMonologue（可选）。**不含** emotion/choices/quest/vendor 元数据 → 选项须由上下文派生（continue/close + 真实 vendor/quest 时的过渡 action），**不伪造**。endReason/memoriesGenerated 仅 complete。

## 8. 红线复核（本阶段不碰）
- `server/**`、API 契约、`api-client` 既有方法语义、现有 eventBus 事件名+payload、`__WX_*`、双击附身释放、WASD/点击寻路探索语义、Phase 2 HUD 链路、Phase 3 F 入口与选择语义。
- 原则上不改 Phaser 对话生成逻辑。结束通知**已存在**（complete + result.ok），故**不新增** `player_dialogue_closed`。

## 9. Phase 4 方案要点
- 分类：`event.tags.player_initiated` + F token 关联 → player_active；其余 dialogue → ambient（不开框）。
- 单一 Session：新 `DialogueSessionProvider`（仅订阅总线：`request_player_dialogue` 建 pending token、`dialogue` 建/更新 session、`player_dialogue_result` 终结、`map_changed`/`control_changed` 关闭）。turns 源 = `dialogue` 事件（单一来源），React 不调 API、不另发 dialogue。
- 模式：Session 开 → `enterLegacyDialogue`；关 → `exit/returnToExploring`（自动，无需手动 Esc）。InteractionController 不再负责进对话态（移除其 `enterLegacyDialogue`）。
- 旧 Panel：flag true 不挂载；`dialogueEvents` 累积在 flag true 时封顶/停积以防泄漏（文档列为可删）。
- portrait：抽 `resolveCharacterPortrait(id)` 复用 `portraitSprite` + `PortraitFrame`。
- 输入：对话态在既有 arbiter 加 Enter/Space/数字键 + WASD 阻断；遮罩挡 canvas 点击。
