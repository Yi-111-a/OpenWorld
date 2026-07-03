# spec/024 — 活小镇 第三步·演出层（对话气泡 + 心情表情 + 跟拍模式 + 今日头条 + 日记计数修正）

- 状态：approved（规划）→ 实现中
- 关联：`docs/living-town-plan.md`（§5 第三步「演出层」）、`spec/017`（`WX-UX-REQ-001~004` 快进/日记先例，本 spec 延续同一前缀）、`harness/requirement-traceability.json`
- 前置：Phase 0–16 + 活小镇第一步（`WX-UX-REQ-001~004`）+ 第二步（关系/传播，另一代理并行）已在工作树，门禁 exit 0。
- 范围：**仅 client（含少量 client 端逻辑）+ 一处已知 server 端只读组合函数瑕疵修复（`diary-compose.ts`）**。不改 `simulation-engine.ts` / `agent-brain/**` / `dialogue-generator.ts` / `server/src/index.ts` / 经济 / 关系模块 / `harness/requirement-traceability.json`。
- 红线沿用：
  - `WX-SEC-REQ-001`——本 spec 不产生任何新的权威状态写入，纯展示层消费既有只读端点（`/api/characters`、`/api/events?fromDay=&toDay=`、`tick_events` 里的 `dialogue` 事件、既有 `diary-compose` 组合函数）。
  - 离线可验证：`npm run verify` 无 key 无外网全绿；新增单测/组件测试零随机、零挂钟。
  - 不破坏 Phase 0–16 与活小镇第一/二步任何既有测试/证据。

## 0. 现状盘点（写 spec 前已核实，避免重复造轮子）

调查确认以下能力**已经存在**，本 spec 只补齐真正缺口，不重写：

| 能力 | 现状 | 文件 |
|---|---|---|
| 对话气泡渲染 | `CharacterSprite.showBubble()` 已在 `playNextDialogueTurn` 逐轮调用，DOM 气泡卡片+尾巴+淡出计时器 | `client/src/objects/CharacterSprite.ts`、`client/src/scenes/WorldScene.ts:676-726` |
| 快进降级不出气泡 | `PlaybackController.devAdvanceTick` 降级分支（`shouldDegradePlayback`）只发 `scene_sync_characters`，不 emit 单事件 → `handleDialogue`/`showBubble` 全程不会被调用 | `client/src/systems/PlaybackController.ts:341-353` |
| 跟拍事件总线 + 相机跟随 | `follow_character`/`unfollow_character` 已接到 `CameraController.followCharacter/stopFollowing`；`CharacterDetail.tsx` 已有「跟随」按钮（`onToggleFollow`/`isFollowing`） | `client/src/scenes/WorldScene.ts:198-204`、`client/src/ui/panels/CharacterDetail.tsx:145-160` |
| emotion 字段 | `/api/characters`、`/api/characters/:id` 均已含 `emotion`/`emotionLabel`（`getEmotionLabel(valence, arousal)`，9 类中文标签） | `server/src/core/emotion-manager.ts`、`server/src/api/routes/characters.ts:34,62` |
| 头条数据源 | `GET /api/events/highlights?minScore=&limit=` 已存在并已有客户端方法 `apiClient.getHighlights()` | `server/src/api/routes/events.ts:39-47`、`client/src/ui/services/api-client.ts:204-206` |
| 日切幕布 | `SceneTransition` 组件 + `scene_ending`/`scene_covered` 事件对已存在 | `client/src/ui/App.tsx:258-295,535-543`、`client/src/ui/panels/SceneTransition.tsx` |

**真正缺口**（本 spec 交付范围）：
1. 同屏对话气泡**上限**（防刷屏）——现有实现每对会话独立播放，无全局并发上限。
2. 心情表情——emotion 字段已有数据，但客户端**从未渲染**（`CharacterDetail` 不显示、头顶名牌也没有表情符号槽位）。
3. 跟拍跨图——`follow_character` 只在**当前激活图**内有效；被跟拍 NPC 自主换图（或玩家自己穿门触发整页重载）后，跟拍状态**不会**跨重载保留、也不会自动切换到 NPC 所在的新激活图（穿行走整页 `location.reload()`，React/Phaser 内存态清零，无恢复通道）。
4. 今日头条——`highlights` 端点与日切事件都已存在，但两者**从未连起来**：日切时没有任何代码调用 `getHighlights` 或渲染头条内容。
5. `diary-compose.ts` 的「着手 N 件/做完 M 件」计数语义瑕疵（见 §4）。

---

## 1. 对话气泡上限（WX-UX-REQ-005）

### WX-UX-REQ-005 头顶对话气泡（延续既有渲染 + 补齐同屏上限与降级门控回归测试）
**状态：** approved
**描述：** 对话气泡渲染复用既有 `CharacterSprite.showBubble()`（不重写气泡视觉/DOM 结构）。新增**全局同屏气泡并发上限**：`playNextDialogueTurn` 派发气泡前统计当前可见气泡数（`characterSprites` 中 `isBubbleVisible()` 为真的数量，`countVisibleBubbles` 纯函数），达到上限（`MAX_CONCURRENT_DIALOGUE_BUBBLES = 4`）时**该轮延后**（不出队、不丢弃，`DIALOGUE_BUBBLE_CAP_RETRY_MS = 400` 毫秒后经 lane 定时器重新检查补播），避免多组对话同时刷屏。降级模式（`shouldDegradePlayback`）下不出气泡的既有行为保持不变（降级分支不 emit 单事件，回归测试覆盖）。
**验收：**
- WX-UX-AC-005a：`CharacterSprite` 新增只读 `isBubbleVisible(): boolean`（DOM 气泡走 `dialogueBubbleVisible` 字段、无 DOM overlay 时的 Phaser 气泡走 `bubbleContainer.visible`）。其可见性判定行为经 `dialogue-bubble-cap.test.ts` 的接口契约（`BubbleVisible`）与 e2e 真实链路覆盖（"phaser" 在 jsdom 下模块加载期抛错，不可直接单测 CharacterSprite，同 AC-006b 说明）。
- WX-UX-AC-005b：`countVisibleBubbles(sprites: Iterable<{isBubbleVisible(): boolean}>): number` 纯函数（`client/src/scenes/dialogue-bubble-cap.ts`，供 `WorldScene` 与单测共用）：5 个精灵中 3 个可见气泡 → 返回 3（表驱动单测，含 0、全部可见、空集合边界）。
- WX-UX-AC-005c：`shouldDeferDialogueTurn(visibleCount: number, cap?: number): boolean`：`visibleCount>=cap` 返回 true，否则 false；`cap` 缺省取导出常量 `MAX_CONCURRENT_DIALOGUE_BUBBLES = 4`（纯函数单测逐值断言，含 `cap-1`/`cap`/`cap+1` 边界与缺省参数分支）。
- WX-UX-AC-005d：降级回归：mock "phaser"（Node EventEmitter 替身）+ mock apiClient 注入含 dialogue 事件的 tick 响应 → ×16 档（188ms）`devAdvanceTick` 后 `"event"` 监听器调用次数为 0（气泡链路不触发）；×1 档（3000ms）对照组调用次数等于事件数（`playback-degrade-integration.test.ts`）。既有 `playback-degrade.test.ts` 阈值用例保持通过。
**测试映射：** WX-UX-TEST-005（`client/src/scenes/dialogue-bubble-cap.test.ts`、`client/src/systems/playback-degrade-integration.test.ts`、既有 `client/src/systems/playback-degrade.test.ts`）
**证据要求：** client vitest 报告；Playwright 截图（同屏多气泡场景，`evidence/living-town-step3-ux/playwright/dialogue-bubbles.png`）。

---

## 2. 心情表情（WX-UX-REQ-006）

### WX-UX-REQ-006 头顶名牌旁心情表情符号
**状态：** approved
**描述：** 新增纯函数 `emotionToEmoji(emotion: string): string`（`client/src/config/emotion-emoji.ts`），把服务端 `getEmotionLabel` 输出的中文标签映射为表情符号；「平静」映射为空字符串（不显示，量化验收见下表）。`CharacterSprite` 新增第二个 DOM 图标槽位 `emotionIconEl`（与既有 `actionIconEl` 并列于 `nameRowEl`，互不覆盖：action 图标表示当前动作、emotion 图标表示心情），新增方法 `setEmotionIcon(emoji: string)`（空字符串隐藏，同 `setActionIcon` 的既有隐藏约定）。`WorldScene.syncCharactersFromServer`/`applyCharacterSnapshotToSprite` 每次快照都调用 `sprite.setEmotionIcon(emotionToEmoji(char.emotion))`（`char.emotion` 字段 `/api/characters` 已返回，快照路径零新增网络请求）。快照同步只发生在开场/日切——对话是情绪的主要变动源，故每次会话收尾（`dialogue` 事件 `phase==="complete"`）追加一次 `refreshEmotionIcons()`（只读拉取 `/api/characters` 并更新全部精灵表情；失败仅 console.warn 不阻塞播放），保证名牌表情在一天之内随对话更新。

**映射表（量化，spec 唯一真值，与 `server/src/core/emotion-manager.ts` 的 9 类标签一一对应）：**

| emotion 标签 | 表情符号 | 显示 |
|---|---|---|
| 平静 | （空） | 不显示 |
| 兴奋 | 😆 | 显示 |
| 满足 | 😊 | 显示 |
| 安宁 | 🙂 | 显示 |
| 愤怒 | 😠 | 显示 |
| 紧张 | 😰 | 显示 |
| 沮丧 | 😞 | 显示 |
| 悲伤 | 😢 | 显示 |
| 无聊 | 😑 | 显示 |
| 未知标签（兜底） | （空） | 不显示 |

**验收：**
- WX-UX-AC-006a：`emotionToEmoji` 对上表 9 项逐值断言（含「平静」→ `""` 与未知字符串输入 → `""` 两个空值分支）。
- WX-UX-AC-006b：图标 DOM 逻辑抽为纯函数 `setIconElementEmoji(el, emoji)`/`isIconElementVisible(el)`（`client/src/objects/character-label-dom.ts`，`CharacterSprite.setActionIcon/setEmotionIcon` 为其薄封装——"phaser" 包在 jsdom 下模块加载期做 canvas 特性探测会抛错，直接测 CharacterSprite 不可行，故抽纯函数测行为）：设 `"😊"` 后 `textContent==="😊"` 且 `display==="inline-block"`；设 `""` 后 `display==="none"`；`null` 元素不抛（jsdom 单测逐值断言）。
- WX-UX-AC-006c：emotion 图标与 action 图标为两个独立 DOM 节点，同时设置互不清空对方内容（`character-label-dom.test.ts` 双元素用例；`CharacterSprite.createDomLabel` 中 `emotionIconEl` 与 `actionIconEl` 为 nameRow 下两个并列 span）。
- WX-UX-AC-006d：真实渲染链路（快照同步 + 对话收尾刷新 → 名牌旁出现非平静表情）由 Playwright e2e 截图证据覆盖（`mood-emoji.png`）。
**测试映射：** WX-UX-TEST-006（`client/src/config/emotion-emoji.test.ts`、`client/src/objects/character-label-dom.test.ts`）
**证据要求：** client vitest 报告；Playwright 截图（角色头顶显示非平静表情，`evidence/living-town-step3-ux/playwright/mood-emoji.png`）。

---

## 3. 跟拍模式（WX-UX-REQ-007）

### WX-UX-REQ-007 跟拍模式（补齐跨图自动切换 + 重载后恢复）
**状态：** approved
**描述：** 单图内跟拍（`follow_character`/`unfollow_character` → `CameraController.followCharacter`/`stopFollowing`）与入口按钮（`CharacterDetail` 「跟随」）**保持既有实现不变**。新增跨图处理：
1. **持久化跟拍意图**：`WorldScene` 的 `follow_character`/`unfollow_character` 监听器（跟拍指令的唯一汇聚点，App 与 CharacterProfileAdapter 两个入口都经它）调用 `writeFollowedCharId(id|null)` 写入/清除 `sessionStorage`（`wx_followed_char`，与既有 `wx_recontrol`/`wx_active_map` 同一约定），并回发 `followed_character_changed` 事件供 React（`App.tsx`）同步 `followedCharId` 高亮态。跟拍中按 Esc（window 捕获相监听，先于 document 捕获相的模态 `useOnEscape` 与快捷键仲裁器；`isModalInteractionActive()` 为 true 时让位）→ 取消跟拍。
2. **跨图检测**：`App.tsx` 新 `useEffect`（依赖 `followedCharId` + `gameTime` 变化沿）：跟拍中且多图世界时查询权威 `/api/characters`，若被跟拍角色的 `mapId` 与 `getActiveMapId()` 不同（`shouldSwitchMapForFollow` 纯函数判定）→ 触发与旁观模式换图相同的既有路径（`setActiveMapId` + `wx_travel_overlay` + `window.location.reload()`，不改 `travelToMap` 本身），in-flight 防重入。
3. **重载后恢复**：`WorldScene.initAsync`（既有 `maybeReacquireControl` 旁边）新增 `maybeReacquireFollow`：读取 `wx_followed_char`，有界重试（150ms×20）等待精灵就绪后恢复相机跟随并回发 `followed_character_changed`；角色不在当前图快照 → 保留记录（后续跨图检测接手），不报错。
4. 单图世界（`isMultiMap()===false`）不受影响（`shouldSwitchMapForFollow` 短路，无跨图检测请求）。
**验收：**
- WX-UX-AC-007a：`shouldSwitchMapForFollow(followedCharMapId: string | null | undefined, activeMapId: string | null, isMultiMap: boolean): boolean` 纯函数：多图 + 不同 mapId → true；单图或相同 mapId 或 `followedCharMapId` 为 null/undefined（角色暂不可见/已离线）→ false（表驱动单测 6+ 组合）。
- WX-UX-AC-007b：`readFollowedCharId()`/`writeFollowedCharId(id \| null)`（`client/src/systems/follow-state.ts`，包裹 `sessionStorage` 读写，不可用时静默降级返回 `null`/no-op，同既有 `wx_recontrol` 容错风格）单测：写后读一致、清空后读为 `null`、mock `sessionStorage` 抛异常时不抛出。
- WX-UX-AC-007c：`shouldEscCancelFollow(isFollowing, isModalInteractionActive): boolean` 纯函数：跟拍中且无阻塞层 → true；有阻塞层（模态/抽屉打开，让位其 Esc 语义）或未跟拍 → false（表驱动单测 4 组合）。
- WX-UX-AC-007d：Esc 取消跟拍的接线以 `shouldEscCancelFollow` 纯函数 + `App.tsx` window 捕获相监听实现；纯函数判定逻辑单测覆盖（AC-007c），端到端行为由 Playwright 跟拍用例覆盖。
**测试映射：** WX-UX-TEST-007（`client/src/systems/follow-state.test.ts`）
**证据要求：** client vitest 报告；Playwright 截图（跟拍中相机随目标移动，`evidence/living-town-step3-ux/playwright/follow-mode.png`）。

## 接缝说明（本条不做）
真正的"跨图重载中途不丢帧"属于既有 `travelToMap`/`wx_travel_overlay` 机制职责，本 spec 不改该机制内部实现，只新增一个触发它的 React 侧条件分支。多图世界的 e2e 证据以现有 seed 世界为准，若目标测试世界本身是单图，则相应用例按 §0 既有约定跳过并在证据 notes 中说明（不得伪造）。

---

## 4. 今日头条（WX-UX-REQ-008）

### WX-UX-REQ-008 今日头条弹报（日切时展示当日最有戏事件）
**状态：** approved
**描述：** 新组件 `DailyHeadline`（`client/src/ui/panels/DailyHeadline.tsx`）：日切进入 `"starting"` 相位时（`App.tsx` 既有 `transitionPhase` 状态机，`gameTime.day > lastKnownDay` 分支），调用 `apiClient.getEvents({fromDay: day-1, toDay: day-1})` 拉取**刚结束那一天**的事件（不用 `/api/events/highlights`：该端点按时间序返回，长跑世界当日事件会被 `limit` 截走），客户端按 `dramScore >= 3`（`HEADLINE_MIN_SCORE`，= drama-scorer 里对话 complete 的基础分，离线确定性世界即可产生头条；在线戏剧事件分更高自然排前）过滤后取最高分一条（决胜：dramScore 降序 → gameTick 升序 → id 字典序，确定性），用 `formatHeadline(event, nameOf)` 纯函数拼报纸风句子。渲染为叠加在日切幕布（zIndex 9999）之上的报纸风卡片（zIndex 10000），`"starting"` 相位出现、`"fade-out"` 相位随幕布同步淡出（1.5s，零新增计时器）、`"hidden"` 相位收场重置。第 1 天开场（无「昨天」）不请求不渲染。无 highlights（该日无 `dramScore>=6` 事件）→ 不渲染任何内容（不显示空壳）。点击头条卡片 → 立即关闭（组件内部 dismissed 态），不等待自动淡出。
**验收：**
- WX-UX-AC-008a：`formatHeadline(event, nameOf)` 纯函数模板（逐值断言）：双人 `dialogue` 事件 → `"第 {D} 天头条：{A}和{B}聊了起来"`，能取到首句时追加 `"：「{首句，>24 字符截断加…}」"`；含 `actionName` 的非对话事件 → `"第 {D} 天头条：{actor}{actionName}"`；`combat_attack` → `"第 {D} 天头条：{actor}对{target}动了手"`；其余兜底 `"第 {D} 天头条：{actor}有了新动静"`。角色名缺失退回原始 id，actorId 全缺显示 `"有人"`。
- WX-UX-AC-008b：组件测试（注入 `loadDayEvents` mock）：`phase="starting"` 时触发一次对 `day-1` 的请求并渲染当日 dramScore 最高事件的头条文本；返回空数组或全部低于门槛（dramScore<3）→ 不渲染任何 DOM 节点。
- WX-UX-AC-008c：点击头条卡片 → 组件不再渲染；`phase="hidden"` → 收场重置，下一个游戏日日切可再次显示新头条。
- WX-UX-AC-008d：同一日切周期内 `phase` 反复变化（starting→fade-out→starting）→ 只请求一次（按「新一天」值去重）；`day=1` 不请求。
**测试映射：** WX-UX-TEST-008（`client/src/ui/panels/__tests__/DailyHeadline.test.tsx`）
**证据要求：** client vitest 报告；Playwright 截图（头条弹报可见态，`evidence/living-town-step3-ux/playwright/daily-headline.png`）。

---

## 5. 日记「着手/做完」计数语义修正（WX-UX-REQ-009）

### WX-UX-REQ-009 diary-compose 作息计数语义一致性修正
**状态：** approved
**描述：** 现状根因（`server/src/api/routes/diary-compose.ts:165-166,174`）：
```ts
const started = events.filter((e) => e.type === "action_start" && e.actorId === characterId);
const completed = events.filter((e) => e.type === "action_end" && e.actorId === characterId);
...
scheduleLines.push(`这一天我着手了 ${started.length} 件事，做完了 ${completed.length} 件。`);
```
`started`/`completed` 各自独立统计当日 `action_start`/`action_end` 事件总数，**未按 `actionId`/时间顺序配对**。当一件事跨日（前一天 `action_start`、当天 `action_end`）或同一 `actionName` 在同日出现多次 start/end 交错时，`completed.length` 可能大于当日 `started.length`，产生「着手 1 件，做完 3 件」这类语义矛盾（做完的事比着手的还多）。

**修复方案**：改为**当日配对统计**——只把「当日 `action_start` 且能在当日找到匹配的 `action_end`（同 `actorId`，`actionName`/`action` 字段相同，且该 `action_end` 的 `gameTick` ≥ 对应 `action_start` 的 `gameTick`，就近配对：每个 start 最多配一个晚于它的、尚未被占用的同名 end）」计为完成；跨日孤立的 `action_end`（当日无匹配 start）不计入 `completed`，改计入新的第三类「延续了昨天的『X』」（若存在则追加一行，不影响主计数语义）；当日 `action_start` 未被配对（未完成/仍在进行）不计入 `completed`，但仍计入 `started`。保证输出语义 `completed ≤ started` 恒成立（同日配对定义下的数学不变量）。
**验收：**
- WX-UX-AC-009a：新增纯函数 `pairActions(events: DiaryEventInput[], characterId: string): { started: number; completed: number; carriedOverFromYesterday: number }`（`diary-compose.ts` 内导出）。同名 `actionName` 一对 start/end（tick 2→6）→ `{started:1, completed:1, carriedOverFromYesterday:0}`。
- WX-UX-AC-009b：回归 `test/diary-endpoint.test.ts` 既有用例（老周开酒馆门 start@2/end@6）→ 配对后仍为 `{started:1, completed:1}`，既有断言 `"着手了 1 件事，做完了 1 件"` 保持通过（零破坏既有测试）。
- WX-UX-AC-009c：新增复现用例：当日只有一条孤立 `action_end`（`actionName:"关酒馆门"`，无当日对应 start）+ 一条当日 `action_start`（`actionName:"扫地"`，无当日对应 end）→ 修复前会输出「着手了 1 件事，做完了 1 件」（语义矛盾：扫地未完成却计入完成数）；修复后输出 `{started:1, completed:0, carriedOverFromYesterday:1}`，日记文案变为「这一天我着手了 1 件事，做完了 0 件。」+ 追加一行「昨天的『关酒馆门』今天才算结束。」（`carriedOverFromYesterday>0` 时追加，`===0` 时不追加，二者均单测覆盖）。
- WX-UX-AC-009d：`counts.actionsStarted`/`counts.actionsCompleted`（API 响应体既有字段）改为使用配对后的值，`composeDiary` 输出的 JSON 形状不变（新增字段仅在需要时以追加文案体现，不引入破坏性 schema 变更；若消费方需要机器可读的 `carriedOverFromYesterday`，作为 `counts` 内新增可选字段，向后兼容——现有消费方忽略未知字段不受影响）。
- WX-UX-AC-009e：同一事件集合多次调用 `composeDiary` 输出逐字节相同（确定性回归，复用既有 `diary-endpoint.test.ts` 的确定性测试模式）。
**测试映射：** WX-UX-TEST-009（`test/diary-endpoint.test.ts` 新增用例 + 回归既有用例全过）
**证据要求：** 根 vitest 报告；`npm run verify` 全绿。

---

## 接缝（与并行代理的边界，本 spec 不做）

1. 关系图/八卦传播（第二步，`spec/020`/`021`）：本 spec 的今日头条只读既有 `dramScore` 排序，不依赖关系/传播系统是否已接线；若尚未接线，`highlights` 可能为空，`DailyHeadline` 按「无 highlights 不显示」的既有验收分支优雅处理，不报错。
2. `simulation-engine.ts`/`agent-brain/**`/`dialogue-generator.ts`：本 spec 零改动，一律通过既有只读端点/事件消费。
3. `harness/requirement-traceability.json`：本 spec 完成后新增 `WX-UX-REQ-005~009` 五个条目由后续统一登记流程（或用户）执行，不在本任务改动范围内（禁区文件）。

## 证据目录
`evidence/living-town-step3-ux/`：`playwright/*.png`（四张：对话气泡上限、心情表情、跟拍模式、今日头条）+ client/根 vitest 报告 + `notes.md`（含遗留/跳过项说明，若多图 e2e 因测试世界为单图而降级为单图断言）。
