# Phase 3 状态 — 人物选中浮签 / 统一输入仲裁 / F 互动入口

> 关联：审计 `phase-3-audit.md`、证据 `phase-3-evidence/`。
> 基线 commit `2928dc2` → 本阶段 4 个功能提交 + 1 个文档/证据提交。
> 离线门禁：client vitest **137 通过**（基线 58 + 新增 79）、root vitest **339 通过**、`tsc --noEmit` + `tsc -p tsconfig.test.json` 0 错、`npm run build` 通过。

## 1. 新增文件

| 文件 | 作用 |
|---|---|
| `ui/state/InteractionUiProvider.tsx` | 交互 UI 单一状态（mode/selectedCharacterId/selectedAt），Context+useReducer，与 HudUiProvider 同构不重复 |
| `ui/input/input-context.ts` | 输入层常量（移动键集、快捷键集、可编辑/覆盖层选择器） |
| `ui/input/input-guards.ts` | `isEditableTarget` / `isModalInteractionActive` / `shouldIgnoreGameShortcut` / `shouldBlockPhaserKeyboard` |
| `ui/input/shortcut-priority.ts` | 纯函数优先级：`resolveEffectiveMode` + `resolveShortcut` |
| `ui/input/useGameShortcuts.ts` | **唯一**顶层捕获相 keydown 仲裁器（Esc/Q/E/F + WASD 守卫） |
| `ui/input/InteractionController.tsx` | F 互动控制器（请求锁、目标选择、`request_player_dialogue`、错误 toast、对话态） |
| `ui/hooks/useInteractionBusBridge.ts` | character_clicked / map_changed / 空白点击 → 选中状态（单订阅） |
| `ui/hooks/useCharacterAnchor.ts` | 锚点 RAF（仅选中时跑，transform 定位卡片+标记，不进 state） |
| `ui/hooks/useNearbyInteraction.ts` | 距离判定（4Hz 轮询，仅质变时 setState） |
| `ui/utils/calculateAnchorPlacement.ts` | 纯函数边缘翻转 + 滞回 + HUD 排除区 |
| `ui/utils/characterScreenPosition.ts` | 读 `__WX_SCENE__.getCharacters()` 屏幕坐标（公开契约） |
| `ui/utils/interaction-distance.ts` | 纯距离评估 + `findNearestInteractable` + `INTERACTION_RADIUS_PX` |
| `ui/errors/game-error-map.ts` | 错误码 → i18n key（未知降级，不泄漏） |
| `ui/components/context/CharacterSelectionMarker.tsx` | 选中环（pointer-events:none、低强度、reduced-motion 静止） |
| `ui/components/context/CharacterAnchorCard.tsx` | 人物锚点浮签（5 态：possess/controlled_self/interact/approach/unavailable） |
| `ui/components/context/InteractionPrompt.tsx` | 底部中央 `[F] 互动` 提示（仅附身且无选中时） |
| `ui/components/character/CharacterProfileAdapter.tsx` | 复用既有 `CharacterDetail` 套 PixelModal（主动“详情”入口） |
| `ui/queries/character-queries.ts`（增 `useCharactersList`） | 角色列表权威源（卡片/距离按 id 查） |
| 测试：`__tests__/` 下 13 个新测试文件 | 见 §测试结果 |

## 2. 修改文件

| 文件 | 修改 |
|---|---|
| `ui/App.tsx` | 新 HUD 分支 `ShopPanel`/`CombatPanel` 的 `selectedCharId` 改为 **`null`**（单击不再驱动其自动显示）；保留组件挂载（不删除） |
| `ui/layout/GameUiRoot.tsx` | ToastViewport 内包 `InteractionUiProvider` + `InteractionControllerProvider` |
| `ui/layout/ContextLayer.tsx` | 由占位填为 选中标记 + 锚点卡 + 详情 Modal |
| `ui/layout/InteractionLayer.tsx` | 由占位填为 总线桥 + 快捷键仲裁 + InteractionPrompt |
| `scenes/WorldScene.ts` | **唯一 Phaser 改动**（见 §6） |
| `i18n/{zh,en}.json` | 新增 `ui.character` / `ui.interaction` / `ui.shortcuts` / `ui.profile` |
| `e2e/{shop,combat,reputation,needs}.spec.ts` | `pinLegacyHud()` 钉到旧 HUD（经济/战斗/需求能力仍验证，走未变的旧 UI） |
| `e2e/player-dialogue.spec.ts` | 触发器单击 → **F 互动**（接管→走近→按 F→断言气泡） |
| `e2e/helpers.ts` | 新增 `pinLegacyHud` |

## 3. 单击行为修改位置
- **Phaser**：`WorldScene.onSpriteClick`（即时 `emit("character_clicked", id)`，**不变**）；`onConfirmedSingleClick` 由“受控单击→发起对话”改为 **no-op**（`WorldScene.ts`）。
- **React**：`useInteractionBusBridge` 订阅 `character_clicked` → `selectCharacter(id)`（仅轻量选中，不开大面板）。
- **App**：新 HUD 下 `selectedCharId` 不再喂 Shop/Combat。

## 4. 输入优先级（从高到低）
文本输入 → Modal/Drawer（含 Profile，自管 Esc）→ Dialogue → Character profile → Character selected → Exploring → Phaser world input。
由 `resolveEffectiveMode`（合并 HudUiState 窗口标记 + 交互 mode）+ `resolveShortcut` 实现；**同一次 keydown 只被一个层处理**（`stopImmediatePropagation` + `preventDefault` 按需）。

## 5. Esc 最终语义（默认：Esc 不释放附身）
- 有覆盖层（system menu / event drawer / profile modal）→ 仲裁器 **defer**，由覆盖层自身捕获相 `useOnEscape` 关闭（其 `stopPropagation` 已阻断 Phaser）。
- `character_selected` → 取消选择 + 阻断 Phaser。
- `legacy_dialogue` → 退出对话态 + 阻断 Phaser。
- `exploring` → 不做事，但仍 **阻断 Phaser**（故不触发 PlayerController 的 ESC 释放）。
- 结论：**Esc 永不意外释放附身**；释放仍只走“双击当前被控角色”。

## 6. 是否修改 Phaser —— 是（已获用户批准的最小加性改动，仅 `scenes/WorldScene.ts`）
唯一原因：玩家主动对话原由 Phaser 单击触发且其精灵气泡只在 Phaser 路径产生；要把触发器换成 F 且保留气泡，必须动此文件。范围：
1. `onConfirmedSingleClick` → no-op（单击不再自动发起对话）。
2. 新增总线监听 `request_player_dialogue {initiatorId,targetId}` → 复用既有 `initiatePlayerDialogue`。
3. `initiatePlayerDialogue` 末尾 `emit("player_dialogue_result", {ok,targetId,error?})`。
**未改**：移动/寻路/双击接管/释放/相机/模拟语义，事件名与既有 payload，`__WX_*` 契约。**未碰** `systems/**`、`server/**`、`api-client` 既有语义。WASD 守卫与 Esc 全在 React 捕获相完成，**不需** Phaser 改动（沿用 `useOnEscape` 已验证手法）。

## 7. anchor 数据来源 / RAF 生命周期
- 来源：仅公开契约 `window.__WX_SCENE__.getCharacters()`（`screenX/Y`、`clickX/Y` 已含画布偏移，**无需** canvas offset 校正）；**不读** sprite/camera/scene 私有属性。
- RAF：仅 `selectedCharacterId` 存在时启动；坐标经 `transform` 写 DOM ref（**不入 React state**）；仅 visible/placement/onScreen 变化才 setState；<1px 跳过；`document.hidden` 暂停；离屏/不在列表→隐藏；卸载 `cancelAnimationFrame`；StrictMode 对称清理（单 RAF）。选中标记与卡片共用**同一** RAF。

## 8. 距离单位与互动阈值
- 单位 **像素**（`/api/characters` x/y 与 `__WX_CONTROL__` x/y 同为世界/精灵像素系）。**禁止**用屏幕坐标算游戏距离。
- 阈值 `INTERACTION_RADIUS_PX = 160`（UI 提示用；服务端无距离校验、仍为最终权威）。被控者实时位置取 `__WX_CONTROL__`，目标位置取角色列表。

## 9. F 目标选择规则
1. 当前选中且合法（同图、在半径内、非被控本人）→ 用之。
2. 无选中 → `findNearestInteractable`（同图、半径内、最近、非自身）→ 选中后再互动（“选中即互动”默认方案）。
3. 无候选 → 一次轻量错误提示（`no_target`），**不发请求**。
4. 校验不过（`too_far`/`different_map`/`same_character`/`missing_position`）→ 对应 i18n toast，不发请求。
5. 请求锁：pending 时重复按 F **不重发**。

## 10. player-dialogue 数据流 + 去重
`F → InteractionController.requestInteraction`（UI 校验）→ `emit request_player_dialogue` → **WorldScene** `initiatePlayerDialogue` → `apiClient.playerDialogue`（既有端点，未改语义）→ `result.events` 逐个 `handleSimEvent`（产精灵气泡 + `emit dialogue`）→ 旧 `DialoguePanel`（按 `conversationId` 去重）→ WorldScene `emit player_dialogue_result` → React 解锁 + 进入 `legacy_dialogue`。
**去重策略**：玩家对话**单一数据源**（只 Phaser `handleSimEvent` 产 `dialogue` 事件）；React **不**自行调用 API、不另发 `dialogue`，故同一次 F 不会开两次对话。`DialoguePanel` 已有 `conversationId` 去重作二次保险。

## 11. 旧面板显示条件变化（新 HUD）
| 面板 | 变化 |
|---|---|
| SidePanel | 新 HUD 本就不渲染；详情改走 `CharacterProfileAdapter`（仅“详情”按钮开） |
| ShopPanel / CombatPanel | **不再因单击自动显示**（`selectedCharId=null`）；组件保留挂载，后续阶段再加入口 |
| QuestPanel | 不变（SystemMenu / Q 主动开） |
| DialoguePanel | 不变（真实对话事件驱动；F 走同一路径喂它） |
| 旧任务入口 | 仍可由 Phase 2 HUD / Q 打开 |
其余旧入口未删除，仅改自动显示条件。

## 12. 测试结果
- **纯函数**：`calculateAnchorPlacement`（中心/四边/四角/768/排除区/滞回/尺寸变化）、`interaction-distance`（同图/异图/同角色/缺位/边界/最近）、`shortcut-priority`（优先级 + Esc/Q/E/F 矩阵）、`input-guards`（input/textarea/select/contenteditable/role/标记/按钮/canvas + 覆盖层）、`game-error-map`。
- **组件**：`CharacterAnchorCard`（5 态 + F pending + 详情）、`CharacterSelectionMarker`（pointer-events/aria/ref）、`InteractionPrompt`。
- **状态/钩子**：`InteractionUiProvider`（全 action）、`useCharacterAnchor`（null/卸载 cancel/StrictMode）、`arbitration`（单订阅、map_changed 清理、Esc 清选/Esc-exploring 阻断 Phaser/WASD 输入框阻断/Q 不阻断/F 触发/空白点击清选 + 当前帧保护）、`InteractionController`（最近选中并发一次、请求锁、too_far/未附身错误、成功进对话态、失败解锁报错）。
- 计：client **137 通过**、root **339 通过**、双 tsc 0 错、build 通过。

## 13. 浏览器证据（真实 dev :3200，1280×720，截图见 `phase-3-evidence/`）
- `hud-loaded`（7 角色）。
- `character-selected`：单击 → **锚点卡可见，shop 面板 0、combat 面板 0**（核心：单击不再弹大面板）。
- `esc-cleared`：Esc → 锚点卡消失。
- `controlled-character`：接管后底部角色 HUD。
- `possessing-select-other`：附身 + 选中他人 → 锚点卡。
- `768-responsive`：768×1024 浮签不溢出。
- `english`：英文语言下选中卡。
> 脚本（不提交）用真实鼠标点击真实精灵，走既有 pointer→character_clicked 路径。控制台无新增错误。

## 14. 已知问题 / 限制
- `legacy_dialogue` 态在玩家对话后保留，直到 Esc/改选/换图复位（不主动强关旧 `DialoguePanel`——按任务不重做对话框，留待 Phase 4）。
- F 互动半径 160px 相对缩小的世界较“贴身”；选中较远者显示“靠近后互动”。服务端无距离校验，仍可经走近触发。
- shop/combat/reputation/needs 的浏览器 e2e 钉旧 HUD（新 HUD 暂无 shop/combat 入口，属设计取舍，后续阶段补）。
- `player-dialogue.spec` 走近为环境游走下的尽力逼近（env 门控、非 CI），含重试。

## 15. 给 Phase 4（新 DialogueBox）的适配信息
- 触发已统一：`request_player_dialogue {initiatorId,targetId}`（React→Phaser）、`player_dialogue_result {ok,targetId,error?}`（Phaser→React）。新 DialogueBox 可直接订阅二者驱动“发起中/成功/失败”。
- 数据源单一：`dialogue` 事件仍由 Phaser 产出；新框替换旧 `DialoguePanel` 时沿用 `conversationId` 去重即可。
- 交互态：`InteractionUiProvider` 的 `legacy_dialogue` + `enter/exitLegacyDialogue` 可直接复用为新框的打开/关闭态；Esc 已在仲裁器接 `exitDialogue`。
- 请求锁 + 错误映射（`game-error-map`）可整体复用。
