# WorldX Fork — 路线图（Harness 工程）

目标：在 WorldX（一句话生成鲜活 AI 世界 + 精美出图）之上，用 Harness 工程把它做成
**可附身、可穿行、有经济与数值、会涌现剧情** 的开放世界。每个 Phase 走 DoD：规格 → 任务 → 测试 → 证据 → 追踪 → `npm run verify` 绿。

## 用户决策（已确认）
- **移动方式**：WASD 实时 **+** 点击寻路，二者都要；**单击=人物面板 / 双击=接管 / 再双击=释放**。
- **模拟共存**：控制某角色时，其余 AI 角色 **照常活动**（边控边模拟）。
- **多图连接**：**边缘门/传送点 + 世界地图快速传送，都要**；大世界要往 **无缝连续** 方向走。
- **数值**：生命值 + 体力两条；体力按游戏时间衰减（约每日 −20%），体力 0 跑不动。
- **真实出图**：env 门控，可降级；离线/CI 永不调用、不泄漏 key。

---

## ✅ 已完成（Phase 0–4，离线 verify 全绿，证据见 `evidence/`）

- **Phase 0 — Harness 引导**：`spec/`+`tasks/`+`harness/`+`docs/adr/`+`evidence/` + vitest + `npm run verify` 离线门禁 + 确定性 provider 替身 + 基线锁定。`spec/001`，ADR-0001。
- **Phase 1 — 自由移动（附身任意角色）**：WASD + 点击寻路；被控角色排除出 AI 决策、其余照常；像素坐标 + 被控标记持久化、重启恢复；玩家主动对话。`spec/002`，ADR-0002。
- **Phase 2 — 多地图生成 + 穿行**：`maps[]` + `mapGraph` + 角色 `mapId`（单图向后兼容）；服务端多图加载/按图作用域/`/api/travel`；客户端边缘门 + 世界地图两种切图；穿行落点在路网上、确定性、不弹回。`spec/003`，ADR-0003。
- **Phase 3 — 经济**：每角色钱包(🪙) + 独立物品库 + 商铺；`resolveBuy/Sell` + `/api/vendor`/`/api/inventory`/`/api/buy`/`/api/sell`；`vendors.json` 确定性生成；购买入 NPC 记忆。`spec/004`，ADR-0004。
- **Phase 4 — 玩家数值与需求**：生命值 + 体力（人人有，体力约每游戏日 −20%）；`/api/needs` + `/api/use-item`（食物/酒回体力、药回生命）；体力 0 → 跑不动；NeedsHud + 背包「用」。顶栏时间流速滑块 ×0.5/×1/×2。`spec/005`，ADR-0005。

> 额外已落地（工具层，未单独成 Phase）：**真实地图出图**——火山引擎 Seedream provider（`/images/generations`）+ 对齐原版 WorldX 的「正上方俯视 / 单一统一画风 / 一主街两侧排布 / 不杂乱」提示词 + `apply-real-map-backgrounds`（出图→缩放到世界尺寸→当背景皮肤）。即将在 Phase 5 正式化。

- **Phase 5 — 精美真实地图（出图正式化）**：设计层(DeepSeek) art 指令 → 套原版硬规则 → Seedream 出图 → 缩放贴合；审查重出可降级；env 门控、不进 CI。`spec/006`，ADR-0006。
- **Phase 6 — 无缝大世界（2×2，整图切块 + 布局优先碰撞）**：一份确定性有机块布局当唯一真值 → 同源导出碰撞 + 程序化背景（所见即所走）；img2img-over-布局让画面跟随碰撞；**整张大图一次出图 → 等分切回 4 块**（相邻边逐像素一致、零缝）；穿行复用 Phase 2。`spec/006` v3，ADR-0006。

---

## 🔜 接下来

### Phase 7 — 任务 / 目标（涌现式、记忆驱动）✅ 已完成
NPC 委托：送物、捎话、打听、采买等小任务，由**记忆系统**确定性生成、可被接取/完成，完成给 🪙/物品奖励；任务状态落库、重启恢复。
**被控玩家与 AI 都可接任务**（AI 经模拟层走同一命令+规则+事件，确定性、守 `WX-SEC-REQ-001`）。**战斗类任务不在本期**（见 Phase 10）。
**出口**：从某 NPC 接到一个记忆驱动的任务并完成获奖；AI 也能接/完成一个任务；非法/越界被拒；`verify` 绿。`spec/007`，ADR-0007。

### Phase 8 — 声望 / 后果 ✅ 已完成
你的行为 → 沉淀为**有向声望分值**（落库、可见、重启恢复）→ 影响其**价格/态度/是否帮你**；声望按角色累积。
声望=有向整数 `[-100,100]`、缺省 0、**从 0 起事件驱动累积**（`resolveReputationDelta` 纯规则映射事件类型→delta，
**不经 LLM**，守 `WX-SEC-REQ-001`）。后果：`resolveBuy` 按 seller→buyer 声望调价（`score=0` 恒等基准价→Phase 3 不变）、
`resolveAcceptQuest` 低声望（戒备 `≤-25`）拒绝托付（默认中性放行→Phase 7 不变）、层级经 `GET /api/reputation` 与商铺面板暴露。
`reputation` 为**附加表**、既有表零改动；买/卖/完成任务在既有单事务内更新声望 + 追加 `reputation_changed` 事件。
**出口**：同一行为对"记得你/欠你人情"的 NPC 与**陌生 NPC（零声望）**产生**可观测的不同反应**（价更低、态度更友好、低声望拒帮）；
非法不改；重启恢复；`verify` 绿。`spec/008`，ADR-0008。

### Phase 9 — NPC 自主行为（需求驱动）✅ 已完成
让 Phase 4 的需求**真正驱动 AI**：饿/累的非被控 NPC 经**确定性纯规则** `decideNeedsAction`（体力<40/生命<50）
自主**用背包食物 / 向同图摊主买食物**并恢复，全程经既有 `resolveBuy`（含 Phase 8 声望）+ 用物规则 + 单事务 + 事件
（守 `WX-SEC-REQ-001`，LLM 不裁定）。`stepAiNeeds` 接入 `simulateTick`，被控排除、有界；**满值恒不动作 → 内置基线逐字节不变**。
**出口已达**：跑若干 tick，低体力 NPC 自主买/用并恢复（`autonomy` 事件落库、重启恢复）；Phase 0–8 零回归；`verify` 绿。`spec/009`，ADR-0009。

### Phase 10 — 战斗（最后一个 Phase，收口）✅ 已完成
战斗机制：`resolveAttack` **确定性纯规则**（固定伤害、hp 钳 [0,100]、击败判定、在场/存活/同图/近邻校验，**LLM 不裁定胜负**）；
`combat-service.attack` 单事务改 hp（复用 Phase 4 `health`，**保留体力**）+ `combat_attack` 事件；`POST /api/attack` 被控守门；
`stepAiCombat` **确定性反击**接入 `simulateTick`（被控排除、有界、窗口限制），**无攻击→零动作→内置基线逐字节不变**。hp 复用 Phase 4 持久化 → 重启恢复。
**出口已达**：被控/AI 角色发起一次战斗 → 规则结算生命值 → 产生战斗事件 → 重启恢复；非法/越界被拒；Phase 0–9 零回归；`verify` 绿。`spec/010`，ADR-0010。
**划界**：战斗类任务（讨伐/护送）、技能/装备/暴击/随机命中、永久死亡为 MVP 后增强（ADR-0010 明确记录）。

---

> **🎉 至此 Phase 0–10 全部完成。** 单一真相：`harness/status.json` / `harness/requirement-traceability.json`。

---

## 后续已完成 Phase（11–15）

### Phase 11–13 — 九宫格世界生成管线 ✅ 已完成
内容富集可玩 bundle（`spec/011`）→ 像素富集 + 内饰 + 无缝接缝（`spec/012`）→ 全局 Blueprint 去棋盘
（连续世界坐标整张蓝图 → 切片 → 道路穿越生 portal → 地形噪声跨 tile 连续，`spec/013`）。

### Phase 14 — 自由智能体大脑 ✅ 已完成
移植 a16z AI Town「大脑」不移植基建：`server/src/agent-brain/`（decision/conversation/memory/bridge/step），
LLM 只产 AgentIntent、桥接层翻译成既有命令（守 `WX-SEC-REQ-001`）；门控 `WX_AGENT_BRAIN` 默认关 →
基线逐字节不变。`spec/014`，ADR-0014。

### Phase 15 — 闭环收口 ✅ 已完成
把 Phase 14 评审发现的"模块建成但闭环未合拢"收口：
**A 大脑记忆闭环**：检索记忆注入自主对话（topK=3、离线关键词降级零 fetch）+ 反思接入 tick
（>500 importance 门、`brain_reflection` tag 隔离、在线 insight 写回），均门控 `WX_AGENT_BRAIN`。
**B AI 任务防卡死**：已接任务 ≥2 游戏日超时放弃回 offered + `quest_abandoned` 事件；
接取按 `fnv1a(aiId|questId)` 确定性分散。
**C 经济循环**：商贩跨游戏日回补已售存量（`seed_qty` 附加列 + `vendor_restocked` 事件）；
负向声望 `combat_attack→-20` / `quest_abandoned→-5`。
**D 提示词外部化**：出图硬约束 8 块提示词入 `generators/map/prompts/prompts.json`
（version+changelog、逐字符一致断言、损坏回退内置常量）。
**出口已达**：7 条 Requirement verified；基线 5 tick 逐字段不变（未重写）；离线 `verify` 全绿。
`spec/015`，tasks/phase-15.yaml，evidence/phase-15。

---

## 模块 / Requirement 前缀
`WX-HARNESS-*`（引导）、`WX-SEC-*`（安全红线）、`WX-MOVE-*`（移动）、`WX-MAP-*`（多地图）、
`WX-ECON-*`（经济）、`WX-NEED-*`（数值需求）、`WX-GEN-*`（生成/出图）、
`WX-QUEST-*`（任务）、`WX-REP-*`（声望）、`WX-SIM-*`（模拟协调）、`WX-COMBAT-*`（战斗）、`WX-UI-*`（前端）、`WX-PERSIST-*`（持久化）。
