# spec/028 — 活小镇 NPC 可见活动状态（到点不发呆）

- 状态：approved（规划）→ 实现中
- 关联：`spec/016`（`ActivityTag`/`TemplateItem`/plan-follow）、`spec/025`（地点归属 + 跨图返程）、
  `spec/024`（`WX-UX-REQ-006` 心情表情符号同款客户端图标模式）、`harness/requirement-traceability.json`
- 前置：Phase 0–16 + 活小镇第一~四步（spec/017–027）已在工作树，门禁 exit 0（基线 1036 测试全绿，commit 55c4fd6）。
- 范围：仅新增一条**独立展示字段**（`character_states.plan_activity_label` / `CharacterState.planActivityLabel`）+
  其读写点 + 客户端展示。**不修改**老动作系统语义（`current_action`/`current_action_target`/
  `action-executor.ts`/`needs-manager.ts` 的 strenuous-action 判定），零副作用。
- 红线沿用：
  - `WX-SEC-REQ-001` —— LLM 不参与本 spec；纯规则赋值（`ActivityTag → 中文文案`查表），零新增 LLM 调用。
  - 离线可验证：`npm run verify` 无 key 无外网全绿；新增测试零随机、零挂钟。
  - 门控：整套新逻辑只在 `WX_AGENT_BRAIN=1` 时产生效果（复用 `planning-step.ts` 已有的"仅被
    `stepAiBrain` 门控路径触达"红线，见该文件顶部注释）；门控关时新字段恒为 `null`，基线行为逐字节不变。
  - 不破坏 Phase 0–16 与活小镇第一~四步任何既有测试/证据。

## 0. 问题现状（写 spec 前已核实，勿重新排查）

第四轮（spec/025）已让 NPC 白天去自己的工作点、晚上回家（"去哪"没问题）。问题在"到了干什么"：
`plan-follow`（`plan-follow.ts` + `planning-step.ts`）只产生 `move_to`/`travel_to_map` 移动意图，
到达目标点后不写任何"当前动作"状态。

老的动作系统（`action-executor.ts` 的 `executeAction`，写 `character_states.current_action`/
`current_action_target`，经 `resolveActionLabel` 算出 `currentActionLabel`，客户端已在渲染）只在
角色被排进"慎思"（`decisionEligible`/`shouldDeliberate` 返回 `true`）时才跑——而 `WX-PLAN-REQ-005`
的唤醒门为了省 LLM 钱，让几乎所有 NPC 几乎所有时间都在"自由 tick"（`brainThrottled`，只调用
`planFollowMove`），不会进这套系统。结果 `currentAction` 长期为 `null`/沿用旧值，人到了地方就干站着，
玩家看不出"卖酒""干活""吃饭"的区别。

**已排除的方案**：直接把 `ActivityTag` 塞进老字段 `current_action`。风险：
- `core/needs-manager.ts` 的 `decayNeeds` 用 `charState.currentAction?.includes(a)`
  （`STRENUOUS_ACTIONS = ["explore","work","exercise","build","repair"]`）判定"是否剧烈活动"来调节
  好奇心衰减速率——`ActivityTag` 里恰好也有叫 `"work"` 的值，若混用会让好奇心衰减语义被计划系统意外
  接管，且两套系统对"work"的含义并不完全对应（老系统的 `"work"` 来自 `action-menu-builder.ts` 的世界
  动作 id，新系统的 `"work"` 是粗粒度日程标签）。
- `action-executor.ts` 的完成/超时逻辑（`action_start_tick`/`action_end_tick` + 第 308/349/396/406 行的
  `currentAction: null` 收尾）假设 `current_action` 只由它自己的状态机驱动；`intent-bridge.ts` 的
  `handleStartConversation`/`leave_conversation` 也把 `current_action` 写成 `"in_conversation"`/
  `"post_dialogue"` 走同一字段。混入计划活动会打乱这些收尾/对话检测逻辑对该字段"要么 null、要么一个
  合法 action id"的隐含假设。

因此本 spec 新增**完全独立**的字段，只读写自己，不参与上述任何判定。

## 1. 展示字段与文案表（WX-ACT-REQ-001）

### WX-ACT-REQ-001 独立的"计划活动展示"字段 + ActivityTag 中文文案表
**状态：** approved
**描述：**
- `server/src/types/character.ts` 的 `CharacterState` 新增 `planActivityLabel?: string | null`
  （可选字段，默认/缺省 `null`，向后兼容既有 fixtures 与手写测试 facade）。
- `server/src/store/db.ts` `runMigrations` 幂等补列 `character_states.plan_activity_label TEXT DEFAULT NULL`
  （旧库无此列时补，镜像既有 `main_area_point_id`/`map_id` 迁移模式）。
- `server/src/store/character-state-store.ts`：`rowToState` 读出该列；`updateCharacterState` 的 patch
  白名单加入 `planActivityLabel`（`undefined` 跳过、显式 `null` 落库清空，与其余字段同惯例）。
- 新文件 `server/src/agent-brain/planning/activity-labels.ts` 导出 `ACTIVITY_LABELS: Record<ActivityTag,string>`
  （`open_shop→"卖酒中"`、`work→"忙着干活"`、`trade→"张罗生意"`、`socialize→"闲逛"`、`rest→"歇着呢"`、
  `eat→"吃饭中"`）与纯函数 `activityLabelFor(tag): string`，从 `planning/index.ts` 桶导出。
**验收：**
- WX-ACT-AC-001a：`activityLabelFor` 对 `ActivityTag` 六个取值均返回上表对应的非空中文文案（单测枚举全部
  六个值，逐一断言）。
- WX-ACT-AC-001b：`CharacterState`/DB 迁移向后兼容：不含该列的旧内存库首次 `getDb()` 后自动补列，读出的
  角色 `planActivityLabel` 为 `null`；`updateCharacterState({ planActivityLabel: "卖酒中" })` 后
  `getCharacterState` 读出的值为 `"卖酒中"`；不传该字段的 patch 不影响已写入的值。
**测试映射：** WX-ACT-TEST-001（`test/activity-label.test.ts`）

## 2. plan-follow 写入 + 生命周期清空（WX-ACT-REQ-002）

### WX-ACT-REQ-002 到达/停留计划段时写入活动标签；对话/打断时清空
**状态：** approved
**描述：**
- `server/src/agent-brain/planning-step.ts` 的 `planFollowMove`：在解出 `segment`（`currentSegment(...)`）
  之后、任何提前 `return` 之前，纯规则同步一次展示字段——`segment` 非空时写入
  `activityLabelFor(segment.activityTag)`；`segment` 为空（当前 tick 无法确定所处计划段）时写入 `null`。
  该写入直接调用 `character-state-store.ts` 的 `updateCharacterState`（不经 `CharacterManager`，与本文件
  既有的 `getCharacterPosition`/`getCharacterMapId` 直读风格一致），且 `safe()` 包裹、绝不抛出。
- `server/src/agent-brain/bridge/intent-bridge.ts` 的 `handleStartConversation`：在双方
  `characterManager.updateState(..., { currentAction: "in_conversation", ... })` 的 patch 里一并加入
  `planActivityLabel: null`（对话中不应显示"卖酒中"这类计划活动）。对话结束后（`leave_conversation`/
  下一次 `shouldDeliberate` 唤醒或下一次自由 tick 调用 `planFollowMove`）会按 §2 规则用当前计划段重新
  写回，无需额外收尾代码。
- 门控：`planFollowMove`/`handleStartConversation` 均只在 `stepAiBrain` 门控（`WX_AGENT_BRAIN==="1"`）
  路径下被调用，门控关时两处改动都不会被执行到，字段恒为初始 `null`，基线逐字节不变。
**验收：**
- WX-ACT-AC-002a：离线确定性世界跑 `stepAiBrain`（`WX_AGENT_BRAIN=1`），某 NPC 当前计划段
  `activityTag="open_shop"` 时，`getCharacterState(id).planActivityLabel === "卖酒中"`；推进到
  `activityTag="rest"` 的段后变为 `"歇着呢"`（同一 NPC 前后两次断言，证明"随时段变化"而非写死）。
- WX-ACT-AC-002b：`dispatchIntent({ kind: "start_conversation", ... })` 成功后，双方
  `characterManager.getState(id).planActivityLabel === null`（即便进入对话前已有非空活动标签）。
- WX-ACT-AC-002c：门控关闭（`WX_AGENT_BRAIN` 未设置）时跑同样的离线仿真，所有角色
  `planActivityLabel` 恒为 `null`，且事件/角色快照与门控引入前逐字节一致（复用
  `plan-sim.test.ts` 的"gate off 字节相同"红线断言模式）。
**测试映射：** WX-ACT-TEST-002（`test/activity-label.test.ts` 追加 + `test/brain-bridge.test.ts` 追加一条
  `start_conversation` 清空断言）

## 3. API 透出 + 客户端展示（WX-ACT-REQ-003）

### WX-ACT-REQ-003 服务端透出 + 客户端头顶/详情面板展示活动标签
**状态：** approved
**描述：**
- `server/src/api/routes/characters.ts` 的 `GET /characters` 与 `GET /characters/:id` 响应体新增
  `planActivityLabel`（分别来自 `s.planActivityLabel`/`state.planActivityLabel`，直接透传，无额外计算）。
- `client/src/types/api.ts` 的 `CharacterInfo` 新增 `planActivityLabel?: string | null`。
- 新文件 `client/src/config/activity-emoji.ts`（镜像 `emotion-emoji.ts` 模式）：
  `ACTIVITY_EMOJI: Record<string,string>` 以 §1 文案表的中文文案为 key（`"卖酒中"→"🍶"`、
  `"忙着干活"→"🔨"`、`"张罗生意"→"🛒"`、`"闲逛"→"🚶"`、`"歇着呢"→"😴"`、`"吃饭中"→"🍚"`），
  未知/空文案兜底空串（不显示）；导出 `activityToEmoji(label): string`。
- `client/src/objects/CharacterSprite.ts`：新增独立图标槽位 `activityIconEl`（同 `emotionIconEl`
  并列、互不覆盖，复用 `character-label-dom.ts` 的 `setIconElementEmoji`）+ `setActivityIcon(emoji)`
  方法；`destroy()` 一并清空引用。
- `client/src/scenes/WorldScene.ts` 的 `applyCharacterSnapshotToSprite`（及其余同步 `char.emotion`/
  `char.currentAction` 到精灵图标的分支，含被控角色早退分支）一并调用
  `sprite.setActivityIcon(activityToEmoji(char.planActivityLabel ?? ""))`。
- `client/src/ui/panels/CharacterDetail.tsx`：状态行在既有 `action` 展示之后追加
  `planActivityLabel` 非空时的 `· 忙着: {label}` 短语（沿用同一行既有深色文字 token，§WX-UX-REQ-010
  红线不变）。`client/src/ui/panels/SidePanel.tsx` 列表行不做改动（保持既有 `currentActionLabel`
  展示位不变，非本 spec 必做项）。
**验收：**
- WX-ACT-AC-003a：`GET /characters`/`GET /characters/:id` 响应含 `planActivityLabel` 字段，值与
  `character_states.plan_activity_label` 一致（含 `null`）。
- WX-ACT-AC-003b：`activityToEmoji` 对 §1 六种文案均返回非空 emoji，未知输入返回空串（单测枚举）。
- WX-ACT-AC-003c：jsdom 组件测试驱动 `CharacterSprite.setActivityIcon`，断言其内部 DOM 图标节点的
  `textContent`/`style.display` 随 emoji 非空/空切换（镜像既有 `character-label-dom.test.ts`/
  `setEmotionIcon` 测试模式）。
- WX-ACT-AC-003d：`CharacterDetail` 组件测试注入 `planActivityLabel` 非空的角色状态，断言渲染的状态行
  文本包含该文案。
- WX-ACT-AC-003e：`npm run verify`（server + client + 根 vitest）exit 0，不引入新的 flaky/skip/空 catch。
**测试映射：** WX-ACT-TEST-003（`server` 侧新增/复用 characters 路由测试；
  `client/src/config/activity-emoji.test.ts`；`client/src/objects/character-label-dom.test.ts` 追加；
  `client/src/ui/panels/__tests__/CharacterDetail.readability.test.tsx` 或新测试文件追加）
**证据要求：** 无需新增 Playwright 截图（复用已有活小镇截图证据链；本 spec 为纯文字/图标叠加，
  不改变布局结构）；`evidence/` 下追加一份本 spec 的 `npm run verify` 全绿快照 + 自验时的活动字段
  变化摘录（离线临时服务端，`WX_AGENT_BRAIN=1 WX_OFFLINE=1`，`skip-to-morning` 推进后查询
  `GET /api/characters`）。
