# 002 — Phase 1：自由移动（附身任意角色）

让玩家**选中任意角色并自由移动它**（WASD 实时 + 点击寻路），被控角色暂停 AI、其余角色**照常活动**，被控角色的权威位置服务端持久化、可重启恢复。决策见 ADR-0002。

**红线：** 被控角色的权威位置由**服务端持久化**（不只客户端）；AI 决策永不覆盖被控角色（`buildTickIntents` 排除它）；
其余角色继续 tick 模拟（两套时钟共存，见 ADR-0002 的协调规则）；移动受可走网格/碰撞与地图边界约束；
玩家移动经校验路径落库（不被 LLM 旁路，守 `WX-SEC-REQ-001`）；不破坏既有观察/回放/上帝模式；离线 `verify` 全绿。

---

### WX-MOVE-REQ-001 选中并接管任意角色
**状态：** approved
**描述：** 客户端：点击任一角色精灵 → 进入"接管"模式（高亮被控角色、显示控制提示）；再次点击空白/按 Esc → 释放。服务端 `POST /api/control { characterId }` / `POST /api/release { characterId }` 设置/清除该角色 `controlledBy`（权威）。同一时刻最多一个被控角色（MVP）。
**验收：**
- WX-MOVE-AC-001：`POST /api/control` 后该角色 `character_states.controlled_by` 非空且 `GET /api/state` 标记其为被控；`release` 后清空；非法 characterId 返回结构化 4xx、不改状态。
**测试映射：** WX-MOVE-TEST-001
**证据要求：** API 往返测试 + Playwright 截图（接管高亮）。

### WX-MOVE-REQ-002 WASD 实时 + 点击寻路移动
**状态：** approved
**描述：** 被控角色支持**两种**输入：(a) WASD/方向键实时移动（逐帧位移，速度有上限）；(b) 点击地面 → 复用 `PathfindingManager`/`CharacterMovement` 自动寻路过去。两者都受**可走网格 `05-walkable-grid.json`/碰撞**与地图边界约束——撞墙/出界被阻挡。方向朝向随移动更新（**复用精灵四向行走帧播放行走动画**，而非仅切待机帧）。
体验细化（同属本 REQ）：
- WASD 实时移动速度与角色自己寻路/游走**同速**（统一取 `CharacterSprite.getWalkSpeed()`，随体型缩放），不再用独立较慢常量。
- **双击同一方向键并保持 → 2× 加速跑**；松开全部方向键退出加速（双击窗口 300ms，按真实 keydown 事件时间戳判定，不依赖帧率）。
- 接管期间 WASD/方向键**只移动人物、不平移相机**（相机平移仍可鼠标拖拽）；被控角色排除出客户端环境游走，避免与玩家输入冲突。
**验收：**
- WX-MOVE-AC-002：对内置世界，接管某角色后：按住 ArrowRight ≥600ms 使其 x 增加 ≥24px 且每个落点 `isWalkable` 为真；点击一个可走点 → 角色寻路抵达该点附近（≤2px）；朝向墙移动时位置不进入阻挡格（碰撞断言）；超出地图边界被钳制。移动中播放行走动画、松键恢复待机；接管时方向键不改变相机滚动；**双击方向键后加速倍率为 2×**（单测断言位移比≈2）。
**测试映射：** WX-MOVE-TEST-002（Playwright 浏览器层 + `player-movement` 纯逻辑单测：碰撞/边界/推进 + 双击加速判定）
**证据要求：** Playwright 移动/加速截图（`evidence/phase-1/playwright/`）+ 碰撞/寻路/加速单测报告。

### WX-MOVE-REQ-003 被控角色排除出 AI 决策；其余照常模拟
**状态：** approved
**描述：** 服务端 `SimulationEngine.buildTickIntents` **跳过** `controlledBy` 非空的角色（AI 不替它决策/移动）；其余角色照常 tick（决策/移动/对话/反思）。被控角色仍可被其他 AI 角色感知（作为环境的一部分）。
**验收：**
- WX-MOVE-AC-003：接管角色 X 后跑若干 tick——X 不出现在该 tick 的 intent/action 集合中、其服务端 location/position 不被 tick 改动；同时至少一个其他角色在这些 tick 内产生了 AI 动作（证明"边控边模拟"）。
**测试映射：** WX-MOVE-TEST-003
**证据要求：** tick 事件序列对照（X 缺席、他者在场）。

### WX-MOVE-REQ-004 权威位置同步 + 像素坐标持久化 + 重启恢复
**状态：** approved
**描述：** `character_states` 扩展 `x,y`(像素，整数) 与 `controlled_by`（迁移兼容：旧库缺列即补默认）。客户端被控角色的位置经 `POST /api/move-self { characterId, x, y }`（节流，服务端校验 walkable + 边界后落库）同步为权威；重启后被控角色从持久化位置恢复。
**验收：**
- WX-MOVE-AC-004：移动被控角色后 `character_states.x/y` 更新为校验过的可走坐标；重启服务端（重放/读库）后该角色出现在同一坐标（±0）；非法坐标（阻挡/出界）被服务端拒绝、保留上一个合法坐标。
**测试映射：** WX-MOVE-TEST-004
**证据要求：** 重启前后坐标对照证据。

### WX-MOVE-REQ-005 释放控制后 AI 就地恢复
**状态：** approved
**描述：** `release` 后被控角色 `controlledBy` 清空，下个 tick 起重新进入 `buildTickIntents`，**从当前持久化坐标**继续 AI（不瞬移回出生点、不漂移）。
**验收：**
- WX-MOVE-AC-005：把角色移动到位置 P 后 release → 之后的 tick 中该角色重新有 AI 动作，且其起始坐标==P（±2px，允许寻路对齐）；不发生回到原 spawn 的瞬移。
**测试映射：** WX-MOVE-TEST-005
**证据要求：** release 前后 tick 对照。

### WX-MOVE-REQ-006 玩家主动对话/交互（经现有端点）
**状态：** approved
**描述：** 被控角色走近另一角色/可交互物 → 玩家可主动发起对话/交互，走 WorldX **既有**对话/交互端点（由玩家触发，而非 AI tick）。对话内容仍可由 LLM 生成，但**落库经既有校验路径**（守 `WX-SEC-REQ-001`）。
**验收：**
- WX-MOVE-AC-006：被控角色对一个邻近 AI 角色发起一次对话往返成功、对话记录入库；该写入经既有对话执行路径（非 LLM 直写）——以流程断言。
**测试映射：** WX-MOVE-TEST-006
**证据要求：** 对话往返测试 + 截图。

### WX-MOVE-REQ-007 玩家自由多轮对话（NPC 先开口 + 输入框无限来回 + 结束收尾）
**状态：** approved
**描述：** 把玩家主动对话（WX-MOVE-REQ-006）从「AI 生成一句开场即收尾」升级为**真·多轮聊天**：被控角色走近任意 AI 角色按 F → 立即冻结世界并弹框、**目标 NPC 先招呼一句**（start 即生成 target 的开场轮）→ 框底 CSS 输入框打字发送 → 服务端用既有 `DialogueGenerator` 为该 NPC 生成回话 → **一来一回、无硬上限** → 玩家点「结束对话」（或二段 Esc：输入框聚焦时首次 Esc=失焦、再次 Esc=结束）才收尾、解冻世界。
服务端持有内存活动会话（`Map<conversationId, DialogueSession>` + `lastTouchedAt` + 惰性 TTL 清理；换世界 `switchWorld` 清表）；运行三函数：`startPlayerDialogue`（建会话 + NPC 开场轮 + 落 `player_initiated` 对话事件，不收尾）、`sayInPlayerDialogue`（追加**玩家原文**轮 + NPC 回话轮、turn 索引连续递增、touch 会话）、`endPlayerDialogue`（`finalizeDialogueSession` 写双方记忆 + 落 complete 事件 + 删会话，幂等）。
**红线：** LLM 输出永不直接改权威状态——内容仍经既有对话执行路径（事件 + 记忆 + schema 校验）落库（守 `WX-SEC-REQ-001`）；玩家文本**原文入库**不经 AI 改写（trim + 空串忽略 + 长度 ≤500 截断）；交互会话推进到末轮**不自动收尾**、仅 `player_dialogue_closed` 才 finalize；不新增第二个全局 keydown 监听（扩展既有仲裁）；离线无 key 可验证（注入 mock/deterministic `DialogueGenerator`，真实 LLM 路径 env 门控/可降级/不泄漏/不进字节断言）；不破坏 F→冻结→弹框、shop/quest、单一 DialogueSession、ref-count 暂停与既有测试。
**验收：**
- WX-MOVE-AC-007（服务端）：被控角色对邻近 AI 角色 `start` → 返回 `{conversationId, turns:[NPC 开场轮], done:false}` 且**对话事件入库**（`player_initiated` 标签、participants 含目标，满足 talk 任务），会话未收尾、双方记忆此时**未**写；`say` 以非空消息 → 返回 `[玩家原文轮, NPC 回话轮]`、turn 索引相对开场**连续递增**、会话 `lastTouchedAt` 被刷新；`end` → `finalizeDialogueSession` 写**双方对话记忆**、落 complete 事件、删会话，且对已删会话再次 `end` **幂等**返回 `{ok:true,done:true}`；过期/不存在会话的 `say`→`409 dialogue_expired`，空串/超长/非被控参与者→`400 bad_request`；TTL 到期会话被惰性清理；`switchWorld` 清空活动会话表；全程**零网络**（离线替身）。
- WX-MOVE-AC-008（客户端）：`DialogueComposer` 在交互会话非 opening 态渲染（`dialogue-composer/-input/-send/-end`），发送中禁用输入并显示「对方在想…」；点发送/按 Enter → emit `player_dialogue_say`，回话 turns 追加到同一会话后清空输入并重新聚焦；点「结束对话」→ emit `player_dialogue_end`，收到 `player_dialogue_closed` 后会话收尾并 `dialogue_active=false` 解冻；输入聚焦时 WASD 不驱动角色、Enter 发送不推进对话、首次 Esc 失焦、再次 Esc 结束；交互（`player_active`）会话推进到末轮**不自动收尾**；`dialogue_expired` → toast 提示并关闭。背景纯 CSS（羊皮纸+木色，不引用任何图片帧）。
**测试映射：** WX-MOVE-TEST-007（服务端：会话存活/TTL/switchWorld 清表 + start/say/end 多轮往返 + 索引连续 + 校验错误 + 离线零网络）、WX-MOVE-TEST-008（客户端：Composer 渲染/禁用、say/end 总线、解冻、Esc 二段、交互不自动收尾、dialogue_expired 关闭）。
**证据要求：** 多轮往返 + 会话生命周期单测报告；客户端组件/仲裁测试；离线 `npm run verify` 全绿日志（对应当前 git commit）。Playwright 端到端截图 env 门控、不进 CI。
