# Phase 3 审计 — 人物选中浮签 / 统一输入仲裁 / F 互动入口

> 目的：在写任何 Phase 3 代码前，核对**真实代码**（不依赖旧文档猜测 payload/方法名）。
> 基线 commit：`2928dc2` · Node `v24.14.1` · UTC `2026-06-28T06:52:43Z`
> 关联 Phase 0 审计（仍准确，已逐条复核）：`docs/ui-redesign/phase-0-audit/{event-contract,keyboard-map,api-usage-map}.md`

---

## 0. 结论速览（含一个与任务假设冲突的重大发现）

| 主题 | 真实现状 | 对 Phase 3 的影响 |
|---|---|---|
| 单击人物 | Phaser `WorldScene.onSpriteClick` emit `character_clicked(id)`；React `App` 设 `selectedCharId` | 新 HUD 下 `selectedCharId` 喂 `ShopPanel`/`CombatPanel` → **单击有商铺/在场的 NPC 会自动弹商店/战斗面板**。需迁移。 |
| 大型角色面板 | 新 HUD **不渲染** `SidePanel`/`CharacterDetail`；自动弹出的是 `ShopPanel` + `CombatPanel`（由 `selectedCharId` 驱动） | "单击不再自动弹大面板" = 让 Shop/Combat 不再被 `selectedCharId` 自动驱动 |
| 双击附身/释放 | Phaser `onSpriteClick` 300ms 窗口内第二次点击 → `toggleControlByDoubleClick` → emit `control_take`/`control_release` | **保持不变**（红线） |
| **F 互动 / 玩家对话** | **F 键全仓库无监听**；但**玩家主动对话已实现且由 Phaser 单击驱动**：`onConfirmedSingleClick`（受控时确认单击另一角色，300ms 后）→ `initiatePlayerDialogue` → `apiClient.playerDialogue` | **⚠️ 核心冲突**：任务要"单击=只选中、F=对话"，但现状是"单击=对话"，且该触发器在 `scenes/WorldScene.ts`（红线"原则上不修改"）。见 §6。 |
| Esc | Phaser `PlayerController` `keydown-ESC` → 受控则 `release()` | 任务要"默认 Esc 不释放附身"。可**纯 React** 捕获阶段拦截，无需改 Phaser（见 §4）。 |
| 输入框聚焦守卫 | Phaser 用 `KeyboardPlugin.addKey` 注册 WASD，`update()` 每帧读 `isDown` | 可**纯 React** 捕获阶段 `stopImmediatePropagation` 拦截，无需改 Phaser（见 §5）。已有 `useOnEscape` 证明该手法可行。 |

> **下一步在实现前必须由用户拍板的唯一阻塞项**：F 互动的落地方式是否允许对 `client/src/scenes/WorldScene.ts` 做**最小、加性**修改（把"玩家对话"的触发从"单击"迁到"F/总线事件"）。详见 §6 与本文件末尾"待决策"。

---

## 1. 单击事件链（真实）

```
真实鼠标单击精灵 (Phaser pointer)
  → CharacterSprite.enableClick 回调 → WorldScene.onSpriteClick(id)        [scenes/WorldScene.ts:671]
      → eventBus.emit("character_clicked", id)   // payload = id:string      [:673]
      → 记录 click 时刻；起 300ms delayedCall → onConfirmedSingleClick(id)   [:689-696]
React 侧：
  App.AppContent useEffect: eventBus.on("character_clicked", (id)=>setSelectedCharId(id))  [ui/App.tsx:311,350]
  selectedCharId 流向（新 HUD 分支，ui/App.tsx:490-491）：
    <ShopPanel selectedCharId={selectedCharId} .../>     // 受控+选中他人+该NPC有vendor → 自动显示
    <CombatPanel selectedCharId={selectedCharId} .../>   // 受控+选中他人+hp!=null → 自动显示
  注意：新 HUD 分支**不**渲染 SidePanel；legacyActions.openCharacterDetail 也只 setSelectedCharId（无渲染出口）。
```

- `character_clicked` payload：**`id: string`**（不是对象）。发送方 `WorldScene.onSpriteClick`，监听方 `App`。
- `__WX_SCENE__.selectCharacter(id)`（e2e 钩子，`WorldScene.ts:1077`）只 `emit("character_clicked", id)`，**不**走 `onSpriteClick`，故**不会**触发对话/双击逻辑（只纯选中）。
- ShopPanel 自动显示条件：`buyerId(受控) && selectedCharId!==buyerId && getVendor()成功`（`ShopPanel.tsx:39-59,114`）。
- CombatPanel 自动显示条件：`attackerId(受控) && selectedCharId && selectedCharId!==attackerId && hp!==null`（`CombatPanel.tsx:77`）。

## 2. 双击事件链（真实，保持不变）

```
WorldScene.onSpriteClick(id)  [:671]
  若 now-上次点击 <= 300ms (CHARACTER_DOUBLE_CLICK_MS) →
     取消待确认单击 timer → toggleControlByDoubleClick(id)                  [:677-686]
       controlled===id ? emit("control_release") : emit("control_take", id) [:700-707]
PlayerController:
  on("control_take", id) → takeControl(id) → POST /api/control → emit("control_changed",{characterId,name})  [:100,125-155]
  on("control_release")  → release()       → POST /api/release → emit("control_changed",{characterId:null,name:null}) [:103,157-173]
```

- `control_changed` payload：**`{ characterId: string | null, name: string | null }`**（PlayerController:151,167）。
- React 单一来源：`useControlledCharacter` provider 订阅一次 `control_changed` + 读 `window.__WX_CONTROL__`（`hooks/useControlledCharacter.tsx`）。**Phase 3 必须复用它，不得新增重复订阅。**
- **红线**：React 不得重新实现双击识别；不得加单击延时器区分单/双击（该逻辑已在 Phaser）。

## 3. Esc 事件链（真实）

- Phaser：`PlayerController` 构造里 `kb.on("keydown-ESC", ()=>{ if(controlledId) release() })`（`PlayerController.ts:65-67`）。Phaser `KeyboardManager` 默认挂在 `window`（冒泡相）。
- React 现有 Esc 监听：
  - `PixelModal`/`PixelDrawer` 经 `useOnEscape`：**`document.addEventListener("keydown", onKey, true)`（捕获相）+ `e.stopPropagation()`**（`overlay-utils.ts:71-85`）。→ 已能在捕获相阻断 Phaser 的 window 冒泡监听（证明纯 React 拦截可行）。
  - `Timeline.tsx`（window 冒泡）、`TimelineManagerModal.tsx`（document）各自监听 Esc。
- **现状问题**：在 `exploring`（无任何 React Esc 监听激活）时按 Esc → Phaser 直接 `release()` 释放附身。任务默认要"Esc 不释放附身"。
- **解决（纯 React，无需改 Phaser）**：新 HUD 顶层加**捕获相** document keydown 仲裁器；对 Esc 一律 `stopImmediatePropagation()` 阻断到 Phaser，再由 React 优先级决定关哪一层（或不关）。这样默认 Esc 不会释放附身。

## 4. 键盘监听位置（真实）

| 键 | 位置 | 层 | 备注 |
|---|---|---|---|
| W A S D / ↑↓←→ | `PlayerController` 构造 `kb.addKey`，`update()` 每帧读 `isDown` | Phaser | 移动；双击方向键加速跑（`down` 事件喂 `player-movement`） |
| ESC | `PlayerController` `kb.on("keydown-ESC")` | Phaser | 受控则 release |
| 单击精灵 / 单击地面 / 门 / 相机 | `WorldScene`/`PlayerController`/`CameraController` pointer | Phaser | — |
| Esc（关闭） | `useOnEscape`(PixelModal/Drawer 捕获相)、`Timeline`、`TimelineManagerModal` | React | — |
| **F / Q / E** | **无** | — | Phase 3 新增；统一在 React 顶层注册一个监听 |

- **Phaser 输入注册位置**：`PlayerController` 构造函数（keys）+ `WorldScene` create（pointer/精灵）。键盘 target = `window`（`main.tsx` Phaser 配置未自定义 `input.keyboard.target`，用默认 window）。
- **输入框聚焦守卫现状**：**无**。在 React 文本框输入 WASD 时 Phaser 仍可能驱动移动（需 Phase 3 守卫；浏览器实测见 §证据）。

## 5. F 当前确实未实现的证据

- 全仓库检索：仅 `PlayerController.ts:65` 有 `keydown-ESC`，无任何 `keydown-F` / `KeyCodes.F` / `"f"` 游戏键监听。
- 教学/HUD 文案历史上提"F 互动"，但无对应键处理（Phase 0 keyboard-map §关键发现 1 已记录）。
- **但**："玩家主动发起对话"的**功能**已存在，只是触发器是**单击**而非 F：
  - `WorldScene.onConfirmedSingleClick`（`:710-715`）：`controlled && id!==controlled → initiatePlayerDialogue(controlled, id)`。
  - `WorldScene.initiatePlayerDialogue`（`:717-726`）：`await apiClient.playerDialogue(initiatorId, targetId)` → 把 `result.events` 逐个喂回 `this.handleSimEvent(ev)`。
  - e2e `e2e/player-dialogue.spec.ts`（WX-MOVE-TEST-006）**锁定**该行为：接管→点击另一精灵→断言出现 `.character-dialogue-bubble:visible`。

## 6. 可复用的 DialoguePanel 接口 + player-dialogue 数据流（关键）

`apiClient.playerDialogue(characterId, targetId)`（`api-client.ts:336-347`）**同步**返回：
```ts
{ ok: boolean; conversationId: string;
  turns: { speaker: string; content: string }[];
  memoriesGenerated: Record<string,string>;
  events: SimulationEvent[]; }
```

**精灵气泡 vs 面板，两条不同的渲染路径：**
- **精灵头顶气泡**（e2e 断言的 `.character-dialogue-bubble`）：仅当 dialogue 事件流经 **Phaser `handleSimEvent → handleDialogue → sprite.showBubble`** 时产生（`WorldScene.ts:495-668`）。
- **底部 `DialoguePanel`**（`panels/DialoguePanel.tsx`）：从 `App.dialogueEvents` 渲染，后者由 **eventBus `dialogue` 事件**累积（`App.tsx:318-328,353`）。而 `dialogue` 事件由 **Phaser `handleDialogue` emit**（`WorldScene.ts:545`）。

**含义**：WorldScene 是 `dialogue` 事件的**生产者**，自身不订阅 bus 的 `dialogue`。因此：
- 若 React 自行 `apiClient.playerDialogue` 后在 bus 上 emit `dialogue` → 只能喂 `DialoguePanel`，**得不到精灵气泡**（Phaser 不消费 bus dialogue）。
- 要保留气泡（e2e 断言、产品体验），玩家对话**必须经 Phaser 的 `handleSimEvent`**。

**去重策略（落地选型）**：当前**只有一条** player-dialogue 数据源（Phaser `initiatePlayerDialogue` → `handleSimEvent` → emit `dialogue`/`sim_event`）。只要 Phase 3 不引入"React 也独立 `playerDialogue` 并 emit"，就**天然不重复**。故首选：**让 F 复用同一 Phaser 路径**（而非在 React 复制一份），从根上避免双开。

## 7. 人物坐标 / Canvas offset 校正（锚点 Hook 用）

- **锚点屏幕坐标**：`window.__WX_SCENE__.getCharacters()`（`WorldScene.ts:1029-1081`）返回 `{ id, name, worldX, worldY, screenX, screenY, clickX, clickY }`。
  - `screenX/screenY/clickX/clickY` **已包含画布相对视口的偏移**（`canvas.getBoundingClientRect().left/top`），即**页面/视口坐标**，React overlay 可直接用，**无需再做 canvas offset 换算**。
  - `clickY = screenY - bodyHeight*0.4*zoom`（身体中心，比脚底更稳）。锚点卡可锚到 `clickX/clickY`（身体中心）或 `screenX/screenY`（脚底）。
- **世界坐标（距离用）**：`CharacterInfo.x/y`（`/api/characters`，像素，与 Phaser sprite 同坐标系）、`CharacterInfo.mapId`；被控者 `window.__WX_CONTROL__ = { id, x, y }`（像素，`PlayerController.publishDebugState`）。
  - **距离单位 = 像素**（world/sprite 同系）。**禁止**用 `screenX/screenY` 算游戏距离。
  - 参考半径：门触发 `DOOR_TRIGGER_RADIUS=36`、释放 `72`（`WorldScene.ts:37-38`）。UI 互动提示半径将新建常量（建议 ~120px，文档记录依据；服务端仍是最终校验权）。
- **数据来源边界**：锚点只读 `__WX_SCENE__.getCharacters()` 公开契约；**禁止**读 sprite/camera/scene 私有属性。

## 8. 当前 AppContent 面板显示条件（新 HUD 分支，`ui/App.tsx:467-509`）

| 面板 | 渲染条件 | Phase 3 处理 |
|---|---|---|
| `SidePanel` | **不渲染**（仅 legacy 分支有） | 详情走新 `CharacterProfileAdapter`（PixelModal 包 `CharacterDetail` 详情） |
| `CharacterDetail` | 仅经 `SidePanel`（legacy） | 同上 |
| `ShopPanel` | `selectedCharId` 驱动自动显示 | **改为不被单击自动驱动**（Phase 3 不新增入口） |
| `CombatPanel` | `selectedCharId` 驱动自动显示 | 同上 |
| `QuestPanel` | `openSignal`（SystemMenu 主动） | 已是主动，保持 |
| `DialoguePanel` | `dialogueEvents`（真实对话事件） | 保持；F 走 Phaser 同一路径喂它 |
| `WorldMap` | `openSignal` | 保持 |

## 9. React Query / 事件 / 性能现状

- QueryClient（`App.tsx:32-40`）：`retry:1, staleTime:5000, refetchOnWindowFocus:false`。`useCharacterDetail` 各自 `staleTime:30_000, enabled:!!id`。
- HUD UI Store：`HudUiProvider`（Context+useReducer，`state/HudUiProvider.tsx`），**只放 UI flag**，不放 server 数据。**Phase 3 在其基础上扩展 InteractionUiState，不另起第二套。**
- `ContextLayer`/`InteractionLayer`（`layout/*.tsx`）：Phase 2 留空占位，**正是 Phase 3 的落点**。
- 单一订阅：`control_changed` 已收敛到 `useControlledCharacter`；`character_clicked` 目前在 App 订阅（Phase 3 新增 interaction hook 再订阅一次，需 StrictMode 安全、map_changed 清理）。
- 无额外 EventSource/高频轮询（除造世界 SSE，不在游戏内）。Phase 3 不得新增 EventSource / 高频轮询 / 每帧 setState。

## 10. map_changed / control_changed payload（逐字核对，勿猜）

- `map_changed`：**`{ mapId: string }`**（`WorldScene.travelToMap` `:1132` `emit("map_changed",{ mapId: toMapId })`）。监听方目前 `WorldMap`。（Phase 0 文档写法 `{...activeMapId}` 为占位，**真实是 `{ mapId }`**。）
- `control_changed`：**`{ characterId: string|null, name: string|null }`**。
- `character_clicked`：**`id: string`**。

---

## 待决策（阻塞实现，需用户拍板）

**F 互动落地路径**与红线"原则上不修改 `client/src/scenes/**`"存在硬冲突：
- 现状：受控时**单击**另一角色 = 发起 `playerDialogue`（在 `WorldScene`）。任务要：**单击=只选中、F=对话**。
- 要让"单击不再触发对话"必须改 `WorldScene.onConfirmedSingleClick`；要让"F 触发对话且保留精灵气泡"必须经 Phaser 路径（React 单独调用得不到气泡，且会与未来产生双开风险）。
- 纯 React 可解决的部分（**不**需改 Phaser）：WASD 输入框守卫、Esc 默认不释放、锚点浮签、选中标记、详情入口、距离判断、错误 Toast、shop/combat 不再自动弹。

→ 见对话中的选项征询。审计本身不改任何运行代码。
