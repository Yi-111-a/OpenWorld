# spec/020 — 活小镇 第二步·关系系统（两轴数值 + 标签状态机 + 影响面接口）

- 状态：approved（规划）→ 实现中
- 关联：`docs/living-town-plan.md`（§4.3 关系系统）、`spec/018`（brain-routing / WX_AGENT_BRAIN 门控先例）、`harness/requirement-traceability.json`
- 前置：Phase 0–16 + 活小镇第一步（快进档 / NPC 日记 / `WX-UX-REQ-00x`）已在工作树，门禁 exit 0。
- 红线：
  - `WX-SEC-REQ-001`——LLM 输出永不直接改权威状态；关系数值只经**纯规则**从既有领域事件派生，LLM 不参与计算。
  - **离线可验证**：`npm run verify` 无 key 无外网全绿；关系累积与状态机全程零挂钟、零未播种随机。
  - **门控默认关**：`WX_AGENT_BRAIN!=="1"` 时累积监听与状态机推进为完全 no-op（不轮询、不写库）；`GET /api/relationships` 门控关时对无数据返回空数组（端点本身不受门控，只是没有数据）。
  - **既有表零改动**：新增 `relationships` 表（镜像 `reputation` 表手法），不改 `events`/`memories`/`reputation` 等既有表结构。
  - **不改禁区文件**：`server/src/index.ts`、`dialogue-generator.ts`、`agent-brain/**`、`simulation-engine.ts` 本 spec 零改动——累积监听通过**订阅既有 `appContext.eventBus`「tick_events」+ 主动扫描 `events` 表水位线**实现，不需要在被禁改的模块里插入调用点。

## 0. 背景与目标

活小镇第一步已交付作息层与体验面。第二步在其上叠加**纯规则关系系统**：好感（affinity）与熟识（familiarity）两轴数值 + 标签状态机（陌生人/熟人/朋友/恋人/仇人），
由既有事件流（对话完成 / 攻击 / 交易）确定性驱动，供后续对话门与经济模块消费（本期只导出接口，不接线）。

**核心设计决策（对照方案 §4.3，含工程取舍说明）**：

1. **数据存储**：新表 `relationships`（有向对 `from_id`→`to_id`），字段 `affinity`（钳制 [-100,100]）、`familiarity`（钳制 [0,100]，只增）、`label`（当前标签）、`labelIsFixed`（出生关系标签是否恒定）、每日累积用量（`dailyKey`+`dailyAffinityUsed`+`dailyFamiliarityUsed`，用于每对每日封顶）。
2. **累积触发方式**：不采用「在 combat-service.ts / economy.ts / dialogue-generator.ts 里插调用」（这些文件是本期禁区，且会侵入其他并行任务的地盘）。改为**事件溯源式派生**：
   - 监听 `appContext.eventBus.on("tick_events", ...)`（既有总线，`simulation.ts`/`fast-forward.ts`/`god.ts` 已在向它 emit，本 spec 零改动这些文件、只订阅）——覆盖自动模拟 tick 产生的事件；
   - **并且**在关系数据的每次读路径（`GET /api/relationships`）与关系服务的公开入口函数中先执行一次**水位线扫描**（`scanAndApplyNewEvents()`：按 `events` 表隐式 `rowid` 从上次处理位置继续读，处理完推进水位线，存于新表 `relationship_watermark`）——这一路覆盖不经过 `tick_events`（如 `/api/attack`、`/api/buy`、`/api/sell`、`/api/player-dialogue/end`）直接写 `events` 表的命令路径，**天然覆盖玩家附身期间产生的同类事件**（这些端点本就先落库到共享的 `events` 表，水位线扫描逐条处理，与事件真正来自谁无关）。
   - 两条路径共用同一幂等派生函数 `applyEventForRelationships(event)`：按事件 `id` 去重（`relationship_processed_events` 记录已处理事件 id），保证同一事件不会被 `tick_events` 推送 + 水位线扫描重复处理两次。
3. **门控**：`WX_AGENT_BRAIN!=="1"` 时，`tick_events` 监听器注册但立即短路返回、水位线扫描函数立即返回（不查询、不写库）——基线库表结构存在（`CREATE TABLE IF NOT EXISTS`，与其余表一致地无条件建表，同 `reputation`/`quests` 等既有先例；建表本身不是「写入数据」，不违反「零写入」承诺）但永远零行。

## 1. 两轴数值与标签状态机（纯函数，`server/src/core/relationship.ts`）

```
affinity     ∈ [-100, 100]  （好感，双向独立存储：a→b 与 b→a 是两条记录）
familiarity  ∈ [0, 100]     （熟识，只增，钳顶 100）
```

### 事件 → 数值规则表（`resolveRelationshipDelta`）

| 事件类型（`SimEventType`） | affinity Δ | familiarity Δ | 备注 |
|---|---|---|---|
| `dialogue`（`data.phase==="complete"`） | +2 | +1 | 双向对称（a→b 与 b→a 各记一次） |
| `combat_attack` | 受害者对攻击者 −40 | 受害者对攻击者 +2 | 单向（仅 target→actor），镜像声望 Phase 15 手法 |
| `npc_goods_sold` / `npc_goods_bought`（公道交易） | +1 | 0 | 双向对称 |
| 和解事件（`event_triggered` 且 `data.reconciliationWith` 存在，god/whisper 或未来命令可写） | +20 | +1 | 接口预留，本期无自动触发源（仅规则与测试覆盖，无 UI 入口） |

### 每对每日封顶（`applyDailyCap`）

- 同一有向对（a→b）**每游戏日**：affinity 累积 ≤ +6、familiarity 累积 ≤ +3（正向封顶；负向事件如 `combat_attack` 不受此封顶——挨打不该有"每日免疫"）。
- 封顶只对**正向来源**（对话、公道交易、和解）的当日累计生效；超出部分丢弃（钳制在封顶而非拒绝写入）。
- 封顶窗口以 `gameDay` 为界（与事件的 `gameDay` 对齐，非挂钟日期）。

### 标签状态机（`resolveRelationshipLabel`，纯函数：`(current, affinity, familiarity, isFixed) => label`）

```
陌生人 --(familiarity > 10)--> 熟人 --(affinity > 40)--> 朋友 --(双向 affinity ≥ 75 且 familiarity ≥ 30)--> 恋人
任意状态：affinity ≤ -50 --> 仇人；仇人 + 和解事件（+20）后回熟人
```

- `isFixed=true`（出生关系，见 §2）→ 标签**恒定不变**，数值仍照常浮动（允许"父子反目"体现在数值但标签栏仍显示 `superior`/`family` 等固定标签，由客户端自行选择展示数值还是标签）。
- 恋人判定为**双向**：需要读取反向记录的 affinity（`getRelationship(b,a).affinity`），单侧规则不判定恋人。
- 标签变化（非 `isFixed`）→ 产生一条 `relationship_change` 领域事件（`SimEventType` 已预留此值、此前未使用），`data: { fromId, toId, previousLabel, newLabel, affinity, familiarity }`，`actorId=fromId, targetId=toId`。

### 影响面纯函数（本期只导出 + 单测，不接线消费方）

- `dialogueAcceptModifier(label: RelationshipLabel): number`——朋友 `+0.15`、仇人 `-0.6`、恋人 `+0.25`、其余（陌生人/熟人）`0`。供未来对话门叠加到基础接受率。
- `priceModifier(label: RelationshipLabel): number`——仇人 `+0.3`（涨价 30%）、其余 `0`。供未来经济模块叠加到既有声望调价 factor。
- 两者均为零 IO 纯函数，签名即文档，供对话门 / 经济模块后续代理接线（本 spec 不改 `dialogue-generator.ts` / `economy.ts`）。

## 2. 出生自带关系（`<worldDir>/config/relationships.json`）

新约定文件（缺文件=空，向后兼容——无此文件的既有世界零变化）：

```jsonc
[
  { "fromId": "npc_3", "toId": "npc_4", "label": "superior", "fixed": true,  "affinity": 20, "familiarity": 40 },
  { "fromId": "npc_4", "toId": "npc_3", "label": "subordinate", "fixed": true, "affinity": 20, "familiarity": 40 },
  { "fromId": "npc_6", "toId": "npc_3", "label": "熟人", "fixed": false, "affinity": 10, "familiarity": 15 },
  { "fromId": "npc_3", "toId": "npc_6", "label": "熟人", "fixed": false, "affinity": 10, "familiarity": 15 },
  { "fromId": "npc_1", "toId": "npc_5", "label": "熟人", "fixed": false, "affinity": 10, "familiarity": 15 },
  { "fromId": "npc_5", "toId": "npc_1", "label": "熟人", "fixed": false, "affinity": 10, "familiarity": 15 }
]
```

- 加载时机：懒加载——`relationship-store.ts` 暴露 `seedFromWorldConfig(worldDir)`，由 `relationships.ts` 路由在**首次**收到请求或首次 `tick_events` 回调时调用一次（幂等：已存在的 `(fromId,toId)` 记录不覆盖，防止重启重复播种覆盖运行期累积）。
- `fixed:true` 的记录 → `labelIsFixed=1`，标签状态机永不改写其 `label`（数值仍随事件浮动）。
- `fixed:false` 或省略 → 视为初始标签的"建议值"，后续状态机接管（可能立刻按数值判定改写）。
- 解析失败 / 文件不存在 → 空数组，不抛（与 `brain-routing.ts` 同一容错风格）。
- 已随本 spec 为 `output/worlds/structure-play` 世界新增种子文件：陈叔（`npc_3`）是阿海（`npc_4`）的工头（`superior`/`subordinate`，固定）；铁锤（`npc_6`）与陈叔（`npc_3`）老相识（`熟人` 起步）；老周（`npc_1`）与苏姐（`npc_5`）邻里（`熟人` 起步）。

---

## Requirements

### WX-REL-REQ-001 关系表结构 + 存取层
`server/src/store/db.ts` 新增 `relationships`（主键 `(from_id,to_id)`）、`relationship_watermark`（单行，记录已处理到的 events 表 rowid）、`relationship_processed_events`（已处理事件 id 去重集）三张附加表（既有表零改动）。`server/src/store/relationship-store.ts` 提供 `getRelationship/getAllRelationships/getRelationshipsFrom/getRelationshipsTo/upsertRelationship/bumpRelationship/setLabel/seedFromWorldConfig/getWatermark/setWatermark/isEventProcessed/markEventProcessed` 同步 API（镜像 `reputation-store.ts` 手法）。

**验收 WX-REL-AC-001**：
- 无记录的 `(a,b)` 读为 `{ affinity:0, familiarity:0, label:"陌生人", labelIsFixed:false }`（缺省=陌生人中性）。
- `bumpRelationship` 读-加-钳-写返回写入后的新值（affinity 钳 [-100,100]、familiarity 钳 [0,100] 且只增：传入负值对 familiarity 无效，即 `familiarity=max(old, clamp(old+delta))` 效果由调用方保证只传非负 delta，store 层仍对 familiarity 做下限钳制到 `old` 防御式测试覆盖）。
- 重启（重新 `initDatabase` 指向同一 db 文件）后既有关系行原样读回（持久化）。
- 测试 `test/relationship-store.test.ts` 全过。

映射测试：**WX-REL-TEST-001**（`test/relationship-store.test.ts`）

### WX-REL-REQ-002 纯规则：数值映射 + 每日封顶 + 标签状态机 + 影响面函数
`server/src/core/relationship.ts`：`resolveRelationshipDelta(eventType, phase?)`、`clampAffinity`、`clampFamiliarity`、`applyDailyCap(used, delta, cap)`、`resolveRelationshipLabel(current, affinity, familiarityForward, isFixed, opts:{mutualAffinity})`、`dialogueAcceptModifier(label)`、`priceModifier(label)`。零 IO、零 LLM、零挂钟、零随机。

**验收 WX-REL-AC-002**：
- `resolveRelationshipDelta`：`dialogue`+`phase="complete"` → `{affinity:2, familiarity:1}`；`combat_attack` → `{affinity:-40, familiarity:2}`；`npc_goods_sold`/`npc_goods_bought` → `{affinity:1, familiarity:0}`；未知类型 → `{affinity:0, familiarity:0}`（表驱动逐条断言）。
- `applyDailyCap`：`used=5, delta=2, cap=6` → 实际应用 `1`（钳到封顶）、`used=6` → 应用 `0`；`cap` 对负值 delta 不生效（原样通过）。
- `resolveRelationshipLabel` 状态机表驱动逐阈值断言：`familiarity=10`→仍陌生人、`11`→熟人；`affinity=40`→仍熟人、`41`→朋友（同时 familiarity>10）；恋人需双向 `affinity≥75` 且 `familiarity≥30`，单向 75 不够；任意状态 `affinity≤-50`→仇人（覆盖已是朋友/恋人的降级路径）；仇人 + 一次 `+20` 和解 delta 应用后若 `affinity>-50` → 回熟人（由调用方按新 affinity 重新过一遍状态机得出，测试验证组合行为）；`isFixed=true` → 输出恒等于 `current`（不随数值变化）。
- `dialogueAcceptModifier`/`priceModifier` 对四种标签值精确断言（含默认 0 分支）。
- 测试 `test/relationship-core.test.ts` 全过。

映射测试：**WX-REL-TEST-002**（`test/relationship-core.test.ts`）

### WX-REL-REQ-003 事件驱动累积（双路径：tick_events 订阅 + 水位线扫描，门控 WX_AGENT_BRAIN）
`server/src/simulation/relationship-listener.ts`：
- `registerRelationshipListener(eventBus)`：订阅 `"tick_events"`，门控关时立即 no-op；门控开时对 payload 里的每个事件调用 `applyEventForRelationships`（按 id 去重）。
- `scanAndApplyNewEvents(opts?)`：门控关时立即返回 `{ processed:0 }`；门控开时从水位线 rowid 之后读取 `events` 表新行（复用 `event-store` 或直接 `getDb()` 查询，按 rowid 升序），逐条 `applyEventForRelationships`（去重）后推进水位线，返回处理条数。
- `applyEventForRelationships(event)`：纯编排（注入 store 读写），对 `dialogue`(complete)/`combat_attack`/`npc_goods_sold`/`npc_goods_bought` 四类事件按 §1 规则调用 `bumpRelationship`（含每日封顶）与状态机（标签变化时落 `relationship_change` 事件），其余类型忽略。`combat_attack` 只写单向（target→actor）；其余三类双向对称写两条记录。

**验收 WX-REL-AC-003**：
- 门控关（默认，`WX_AGENT_BRAIN` 未设或非 `"1"`）：`registerRelationshipListener` 挂接后 emit `tick_events` 携带 `dialogue`(complete) 事件 → `relationships` 表零行；`scanAndApplyNewEvents()` 返回 `{processed:0}` 且零查询写入（用注入的 spy store 断言零调用）。
- 门控开：
  - 一次 `dialogue` complete 事件（a,b 参与）→ 经 `tick_events` 路径 → `getRelationship(a,b)` 与 `getRelationship(b,a)` 均 `affinity+2, familiarity+1`。
  - 同一事件**不会**因为同时被水位线扫描到而重复应用（去重断言：先 emit tick_events 处理一次，再调用 `scanAndApplyNewEvents()`，数值不再变化）。
  - 直接写入 `events` 表（不经 `tick_events`，模拟 `/api/attack`、`/api/player-dialogue/end` 等命令路径行为）的 `combat_attack` 事件 → 未经 `tick_events` 广播、仅存在于表中 → 调用 `scanAndApplyNewEvents()` 后 `getRelationship(victim, attacker)` 出现 `-40/+2`（**验证玩家附身期间产生的同类事件同样计入**——因为这些端点本就先落库到共享 `events` 表，与是否经过 `tick_events` 无关）。
  - 每对每日封顶：连续 4 次 `dialogue` complete（同一天）→ affinity 累计止步 `+6`（非 `+8`）、familiarity 止步 `+3`。
  - 标签跨越阈值 → 落一条 `relationship_change` 事件，`data.previousLabel`/`newLabel` 正确。
- 测试 `test/relationship-accumulate.test.ts` 全过。

映射测试：**WX-REL-TEST-003**（`test/relationship-accumulate.test.ts`）

### WX-REL-REQ-004 出生关系种子加载
`relationship-store.ts` 的 `seedFromWorldConfig(worldDir)`：读 `<worldDir>/config/relationships.json`（缺文件/解析失败→空数组，不抛），对每条记录若 `(fromId,toId)` 尚无记录则写入（`labelIsFixed` 按 `fixed` 字段），已有记录（重启后）不覆盖。`output/worlds/structure-play/config/relationships.json` 按 §2 新增种子（陈叔↔阿海上下级、铁锤↔陈叔熟人、老周↔苏姐熟人）。

**验收 WX-REL-AC-004**：
- 给定 §2 示例文件 → `seedFromWorldConfig` 后 6 条记录存在，`labelIsFixed` 与 `label`/初始数值符合文件。
- 缺文件 → 返回且零行写入，不抛。
- 幂等：先手动 `bumpRelationship` 改变某对数值，再调用 `seedFromWorldConfig`（同一文件含该对）→ 该对数值**不被重置**（幂等不覆盖运行期累积）。
- `structure-play` 种子文件内容与 §2 描述一致（陈叔/阿海/铁锤/老周/苏姐对应 `npc_3/npc_4/npc_6/npc_1/npc_5`）。
- 测试 `test/relationship-seed.test.ts` 全过。

映射测试：**WX-REL-TEST-004**（`test/relationship-seed.test.ts`）

### WX-REL-REQ-005 只读 API `GET /api/relationships`
`server/src/api/routes/relationships.ts`：模块加载时向 `appContext.eventBus` 注册 `registerRelationshipListener`（一次性，镜像 `app-context.ts` 内部 `registerTickEventsHandler` 的"注册标记防重复"手法）。`GET /api/relationships` 处理前：若门控开，先懒播种（`seedFromWorldConfig`，幂等）+ 追一次 `scanAndApplyNewEvents()`（保证纯读命令路径产生的事件也已反映），再返回全量边 `[{from,to,affinity,familiarity,label,labelIsFixed}]`（按 `from,to` 字典序）。门控关或无数据 → 返回空数组（`200 []`），不 500。

**验收 WX-REL-AC-005**：
- 门控关：`GET /api/relationships` → `200`，`body` 为 `[]`（即使 `events` 表里有 dialogue complete 事件）。
- 门控开 + 种子文件 + 若干 dialogue complete 事件（不经 tick_events，直接落库模拟玩家路径）→ `GET /api/relationships` → 返回边包含种子对 + 事件派生对，数值符合规则。
- 两次连续 `GET` → 第二次不重复累积（水位线 + 去重生效，数值不变）。
- 测试 `test/relationship-endpoint.test.ts`（supertest）全过。

映射测试：**WX-REL-TEST-005**（`test/relationship-endpoint.test.ts`）

### WX-REL-REQ-006 客户端关系图面板
`client/src/ui/panels/RelationshipGraph.tsx`：环形布点（N 个角色均匀分布在圆周，节点=角色名，边按 `label` 着色：朋友绿 `#00b894`、仇人红 `#e74c3c`、恋人粉 `#fd79a8`、上下级（`superior`/`subordinate`）蓝 `#74b9ff`、熟人/陌生人灰），边旁标注 `affinity/familiarity` 数值。入口：`TopBar` 新增按钮（镜像 `sandboxChatOpen` 模式），门控/无数据时显示"暂无关系数据"占位而非白屏。

**验收 WX-REL-AC-006**：
- 组件测试（注入 loader，不走网络）：给定 5 条边的 fixture → 渲染 5 条连线 + 对应节点标签，边颜色按 `label` 映射正确（逐值断言 style/data-attr）。
- 空数组 → 渲染占位文案，不抛、不白屏。
- 加载失败（loader reject）→ console.warn + 占位文案（不吞异常）。
- 测试 `client/src/ui/panels/__tests__/RelationshipGraph.test.tsx`（client vitest 独立配置）全过。

映射测试：**WX-REL-TEST-006**（client vitest）

---

## 允许修改路径
- `server/src/store/db.ts`（新增 3 张附加表，既有表零改动）
- `server/src/store/relationship-store.ts`（新建）
- `server/src/core/relationship.ts`（新建，纯函数）
- `server/src/simulation/relationship-listener.ts`（新建）
- `server/src/api/routes/relationships.ts`（新建）
- `client/src/ui/panels/RelationshipGraph.tsx`（新建）
- `client/src/ui/panels/TopBar.tsx`（新增入口按钮，最小改动）
- `client/src/ui/services/api-client.ts`（新增 `getRelationships`）
- `client/src/types/api.ts`（新增 `RelationshipEdge` 类型）
- `client/src/i18n/zh.json` / `en.json`（新增 `relationships.*` 词条）
- `output/worlds/structure-play/config/relationships.json`（新建种子）
- `test/**`、`client/src/ui/panels/__tests__/**`（新增测试）
- `spec/020-living-town-relationships.md`（本文件）

## 禁止修改路径（其他代理在改 / 红线）
- `server/src/index.ts`（新路由注册行写入任务汇报，由集成者统一接）
- `server/src/simulation/dialogue-generator.ts`
- `server/src/agent-brain/**`
- `server/src/simulation/simulation-engine.ts`
- `harness/requirement-traceability.json`（新增条目写入任务汇报）
- LLM 层（`server/src/llm/**`）

## 接缝（供后续接线，本期只导出接口）
- `dialogueAcceptModifier(label)`——对话门基础接受率 `0.8` 之上叠加（`core/relationship.ts` 导出）。
- `priceModifier(label)`——经济模块单价 factor 之上叠加（`core/relationship.ts` 导出，与 `core/reputation.ts` 的 `adjustUnitPrice` 同层级，未来可组合）。
