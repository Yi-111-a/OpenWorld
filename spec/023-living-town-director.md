# spec/023 — 活小镇 第三步之导演系统 + 第二步两条尾巴（跨图旅行汇聚 / 仇人加价接线）

- 状态：approved（规划）→ 实现中
- 关联：`docs/living-town-plan.md`（§5 第三步「涌现验收 + 看得见」之"导演系统"、§4.3 关系影响面"物价"、
  §3 施工计划第二步"跨图旅行汇聚"缺口）、`harness/requirement-traceability.json`
- 前置：Phase 0–16 已 verified；spec/016（`WX-PLAN-REQ-001..010`）、spec/019（`WX-PLAN-REQ-011..014`，
  同图汇聚窗口）、spec/020（`WX-REL-REQ-001/002`，关系数值+`priceModifier`已导出未接线）、
  spec/021（`WX-GOSSIP-REQ-001..006`，确定性八卦）均已在工作树完成（`implemented`，未 `verified`）。
- **已确认的既有事实（与任务原始设想的修正）**：
  1. `server/src/core/map-travel.ts` 的 `resolveTravel()` 当前对 `isControlled:false` 恒返回
     `{ ok:false, error:"仅被控角色可跨图穿行" }`（`test/travel.test.ts:56` 断言此行为，禁止破坏）。
     **不存在任何"NPC 历史上就会跨图游走"的既有自主跨图通道**——`agent-brain/planning/**` 的
     `plan-follow`/`world-resolver`/`stepAiBrain` 的 `move_to` 全部是单图像素坐标操作
     （`agent-brain/bridge/intent-bridge.ts` 的 `handleMoveTo` 直接 `setCharacterPosition`，从不检查
     `mapId` 切换）。`test/plan-density.test.ts:160-179` 的"known gap"测试明确记录了这个缺口
     （苏姐 `npc_5`@`cell_0_1`、铁锤 `npc_6`@`cell_1_1` 独居本图、对话计数恒 0），本规格正是补上它。
  2. `resolveTravel` 是**零 IO 纯函数**，其 `isControlled` 参数只是"这次调用是否代表一次合法穿行请求"
     的标志位，而非"角色是否被玩家接管"的强校验——`POST /api/travel` 路由层自己已经用
     `getControlledBy(characterId)` 做了真正的接管校验（`travel.ts:67`）才把 `true` 传进来。
     `agent-brain/bridge/intent-bridge.ts` 的既有设计（见其文件头注释）本就是"受信任的模拟层直接调用
     核心服务，绕过面向玩家 HTTP 端点的 409 门"（`handleMoveTo`/`handleBuy` 皆如此，不经
     `/api/move-self`/`/api/buy` 的 `getControlledBy` 校验）——本规格新增的 planning 层跨图移动遵循
     **同一既有模式**：直接调用纯函数 `resolveTravel({ ..., isControlled: true })`
     （因为这次调用本身就代表"这是一次受信任的、合法的跨图请求"，与玩家是否点了接管无关），
     不修改 `map-travel.ts`/`travel.ts` 任何一行、不放宽 `POST /api/travel` 的玩家门禁
     （`test/travel.test.ts` 现有断言全部保持通过）。
- 共存约束：与实验代理在 `relationship-listener.ts`/`core/relationship.ts` 上并行——本规格只读**导入**
  已导出的 `priceModifier`/`getRelationship`（`store/relationship-store.ts`），不修改这三个文件。
- 红线：
  - `WX-SEC-REQ-001`——LLM 输出永不直接改权威状态；导演系统的在线 LLM 润色只产文案字符串，
    事件注入/记忆写入/价格计算全部经既有确定性通道（`eventStore.appendEvent`/
    `memoryManager.addMemory`/`resolveBuy`），LLM 失败或缺席 100% 回退模板，永不阻塞 tick。
  - **离线可验证**：`npm run verify` 全程无 key 无外网全绿；确定性路径不发网络请求。
  - **确定性**：同一 `(worldSeed, gameDay)` → 导演种子选中结果、跨图移动目标、价格计算逐字节相同；
    不挂钟、不使用未播种 `Math.random`。
  - **向后兼容**：`resolveBuy` 新增可选参数默认不改变现有 3 个调用点（`economy.ts` 路由、
    `needs-ai.ts`、`intent-bridge.ts`）在未显式传参时的行为；`plan-follow`/`world-resolver` 新增的
    跨图分支只在"本图仅自己一个 NPC 且处于 evening 汇聚窗口段"时才可能触发，其余情况路径不变。
  - 门控：本规格全部新行为默认关，仅 `WX_AGENT_BRAIN=1` 时启用；关闭时三个子系统
    （导演/跨图汇聚/仇人加价）在 `pnpm phase:verify` 全量测试下逐字节基线不变
    （不新增事件、不新增位置写入、不改变任何价格）。

## 0. 背景与目标

`docs/living-town-plan.md` §5 第三步要求："drama 低迷 2 游戏日 → 种子库 seeded 抽事件注入"的**导演系统**；
§3 第一/二步遗留两条尾巴：(a) 苏姐/铁锤独居图对话计数恒 0（§4.3 无从谈起的孤岛 NPC 问题）、
(b) `priceModifier`（仇人 +30%）已在 spec/020 导出但"本期只导出+单测"未接线消费方。本规格一次性收口这三项。

## 1. 导演系统（`WX-DIR-REQ-001/002`）

### 1.1 种子事件库 `server/src/simulation/director-seeds.ts`

纯数据模块，导出：

```ts
export interface DirectorSeedEvent {
  id: string;                       // 稳定 id，如 "cargo_theft"
  broadcast: string;                // 全体/按图广播文案（离线模板）
  scope: "global" | "map";          // 广播范围；"map" 时从有 NPC 的图里 seeded 选一张
  tags: string[];                   // 供 drama/扩散度量的标签
  memoryInjections?: Array<{
    /** 目标筛选：按职业关键词（复用 templates.ts 的 KEYWORD_BUCKETS 思路，纯字符串包含匹配）
     *  或 "all"（scope 范围内全体）。 */
    targetRoleKeyword?: string;
    content: string;                // 该角色收到的第一人称记忆内容（离线模板）
    importance: number;             // 6–8（方案 §5 要求区间）
  }>;
}

export const DIRECTOR_SEEDS: DirectorSeedEvent[] = [ /* ≥6 条 */ ];
```

≥6 个种子事件（赛博朋克运河区气质），例如：`cargo_theft`（货船失窃）、`blackout`（停电）、
`mysterious_visitor`（神秘外客）、`stall_crackdown`（摊位整顿）、`anonymous_note`（酒吧匿名留言）、
`dock_overtime_order`（码头加班令）。每条至少一个 `memoryInjections` 项（按角色职业关键词或全体）。

纯函数 `pickDirectorSeed(seeds, usedRecently, seedNum): DirectorSeedEvent | null`：
从 `seeds` 中排除 `usedRecently`（7 游戏日内已用过的 id）后，用 `seedNum`（FNV1a 派生）确定性选一条；
候选为空 → 返回 `null`（不是异常，调用方当天跳过）。

### 1.2 触发器 `server/src/simulation/director.ts`

```ts
export interface DramaMetricInput { events: SimulationEvent[]; /* 近 2 游戏日事件（含 dramScore） */ }
/** 日均 drama 分：sum(dramScore)/覆盖天数。空事件 → 0（视为低迷，允许触发）。 */
export function averageDailyDramaScore(events: SimulationEvent[], days: number): number;

export const DRAMA_LOW_THRESHOLD = 2.0; // 日均 dramScore 阈值，量化：连续 2 日 < 2.0 → 低迷
export const DIRECTOR_COOLDOWN_DAYS = 7; // 同一种子 7 游戏日内不重复抽中

export interface MaybeDirectParams {
  worldManager: WorldManager;
  characterManager: CharacterManager;
  gameTime: GameTime;           // 调用时刻（tick===0 的新一天）
  /** 在线润色（可选）：缺省 → 纯模板；提供 → 尝试润色 broadcast 文案，失败/超时回模板。 */
  polishClient?: { polish(seed: DirectorSeedEvent): Promise<string | null> };
}
export interface MaybeDirectResult {
  triggered: boolean;
  seedId?: string;
  event?: SimulationEvent;      // 注入的 event_triggered 事件（tags 含 "director"）
  memoriesWritten: number;
}
/** 门控：调用方必须已确认 WX_AGENT_BRAIN==="1"；本函数自身也再兜底判一次（双保险，防止未来
 *  调用点遗漏门控），非 "1" 时函数体第一行直接返回 { triggered:false, memoriesWritten:0 }。 */
export async function maybeDirect(params: MaybeDirectParams): Promise<MaybeDirectResult>;
```

- 判定：读最近 2 游戏日 `eventStore.getEventsByTimeRange`（`{day: gameTime.day-2, tick:0}` 到
  `{day: gameTime.day-1, tick: 上限}`），`averageDailyDramaScore < DRAMA_LOW_THRESHOLD` → 低迷。
  `gameTime.day < 2`（游戏刚开始不足 2 天历史）→ 视为"数据不足，不触发"（`triggered:false`），
  避免第 0/1 天必然低迷造成的误触发噪音。
- `usedRecently`：读 `worldManager.getGlobal("director:used_seeds")`（JSON 数组
  `{seedId, day}[]`），过滤 `day >= gameTime.day - DIRECTOR_COOLDOWN_DAYS` 的条目。
- 选中后：
  1. `scope==="map"` 时用 seed 派生数再从"当前有 ≥1 NPC 驻留的图"里选一张（无图可选 → 退化 `global`）。
  2. 文案：`polishClient` 存在则 `await polishClient.polish(seed)`（try/catch 包裹，超时/异常/返回
     `null`/空串 → 回退模板 `seed.broadcast`）；否则直接用模板。
  3. **复用既有机制而非改 `god.ts`**（`god.ts` 禁止修改）：直接调用
     `eventStore.appendEvent({ type:"event_triggered", data:{ description, source:"director", seedId },
     tags:["director","seeded_event", ...seed.tags] })` + 对匹配 `memoryInjections` 的角色调用
     `characterManager.memoryManager.addMemory({ type:"observation", content, importance, tags:["director"] })`
     ——与 `god/broadcast` 处理程序逐行同构（同一批底层调用），满足"复用内部机制、不走 HTTP"的意图。
  4. 写回 `worldManager.setGlobal("director:used_seeds", JSON.stringify([...kept, {seedId, day: gameTime.day}]))`。
- 失败处理：任何步骤抛出 → 整个函数 try/catch 兜底返回 `{triggered:false, memoriesWritten:0}`，
  绝不抛出、绝不污染 tick（镜像 `stepAiBrain`/`stepAiNeeds` 的 house style）。

### 1.3 接线（`simulation-engine.ts`，本规格允许修改的唯一生产代码文件之一）

```ts
if (didAdvanceDay) {
  try { stepVendorRestock(gameTime); } catch { ... }
  events.push(...await this.runCycleTransition(previousTime));
  return this.finalizeTickEvents(events);
}
// 本 tick 是新一天的第一个非过渡 tick（gameTime.tick===0 走到这里，因为 didAdvanceDay 分支
// 已经消费了"日边界"那一 tick 并 return——此处是新一天真正开始后的第一次 simulateTick 主体）。
if (gameTime.tick === 0 && isBrainEnabled()) {
  try {
    const directorResult = await maybeDirect({ worldManager: this.worldManager, characterManager: this.characterManager, gameTime });
    if (directorResult.event) events.push(directorResult.event);
  } catch (err) { console.error("[SimEngine] Director step error:", err); }
}
```

插入点：紧跟在 `didAdvanceDay` 分支之后、`controlledIds` 赋值之前（minimal-invasiveness，镜像
`shouldRunMicroReflectionWave` 一个谓词+一个受控调用的既有写法）。`isBrainEnabled` 从
`agent-brain/step.ts` 导入（已导出）。门控关闭时 `isBrainEnabled()` 为 `false`，整个 `if` 块不执行，
**不调用 `maybeDirect`、不读取任何状态**——基线逐字节不变。

**验收 WX-DIR-AC-001**：
- `WX_AGENT_BRAIN` 未设置/非 `"1"` → 跑任意天数，`maybeDirect` 从未被调用（spy 断言 0 次），
  事件表/记忆表无 `tags` 含 `"director"` 的行。
- `WX_AGENT_BRAIN=1`：构造连续 2 游戏日 0 条 `dialogue`/`event_triggered` 事件的世界 → 第 3 天
  `tick===0` 时 `maybeDirect` 触发（`triggered:true`），产生 1 条 `event_triggered` 事件
  （`tags` 含 `"director"`、`"seeded_event"`）+ ≥1 条记忆（若种子含 `memoryInjections`）。
- 同一世界同一 `worldSeed` 重复构造相同输入序列 → 选中的 `seedId` 逐字节相同（确定性）。
- 连续触发同一世界跨 7 游戏日以上 → 同一 `seedId` 不在 7 日内重复出现（除非种子库耗尽这一情况
  单独测试：全部种子都用过 → `pickDirectorSeed` 返回 `null` → `triggered:false`，不抛）。
- 在线 `polishClient` 抛出/超时 → 事件的 `data.description` 回退为模板文案，不影响
  `triggered:true`/记忆注入正常发生。
- 测试 `test/director-trigger.test.ts` 全过。

映射测试：**WX-DIR-TEST-001**（`test/director-trigger.test.ts`）

**验收 WX-DIR-AC-002（drama 判定 + 冷却纯函数）**：
- `averageDailyDramaScore([], N)` → `0`（空输入不抛、不产生 `NaN`）。
- 构造 2 天共 4 条事件（dramScore 已知）→ 手算日均值与函数输出逐位相等。
- `pickDirectorSeed`：`usedRecently` 含全部种子 id → 返回 `null`；排除后 seed 数值不同 → 选中不同种子
  （至少验证两个不同 `seedNum` 产生不同 `id`，量化断言而非"看起来随机"）。
- 测试 `test/director-seeds.test.ts` 全过。

映射测试：**WX-DIR-TEST-002**（`test/director-seeds.test.ts`）

## 2. 跨图旅行汇聚（`WX-PLAN-REQ-015`）

### 2.1 目标

`docs/living-town-plan.md` §3 第二步遗留：苏姐（`cell_0_1`）/铁锤（`cell_1_1`）独居本图永远没人聊。
`structure-play` 世界的 `mapGraph` 已连通 `cell_0_0 ⇄ cell_0_1` 与 `cell_1_0 ⇄ cell_1_1`（`cell_0_0`
是老周的酒吧所在图）——给这两个孤岛 NPC 的 **evening 段（汇聚窗口，spec/019 REQ-013 的既有语义）**
新增"跨图去邻图酒吧"的可能性。

### 2.2 数据与纯函数（`server/src/agent-brain/planning/cross-map.ts`，新文件）

```ts
export interface CrossMapTarget { mapId: string; viaPortal: true; }
/**
 * 仅当（a）本 NPC 是其所在图的唯一角色（isolated）且（b）该图与某相邻图之间存在 mapGraph 边，
 * 从候选相邻图中 seeded 选一个作为"今晚去邻图串门"的目标。纯函数：不查库，候选/isolation 由调用方
 * （world-resolver 的世界 facade）传入。
 */
export function pickCrossMapEveningTarget(
  currentMapId: string,
  isIsolated: boolean,
  adjacentMapIds: string[],
  seed: number,
): CrossMapTarget | null;
```

- `!isIsolated || adjacentMapIds.length===0` → `null`（不跨图，沿用既有同图 evening 逻辑）。
- 否则用 `seed` 确定性从 `adjacentMapIds` 选一个（字典序数组 + `hashString` 取模，镜像
  `world-resolver.ts` 的 `pickPoint` 手法）。

### 2.3 接线（`server/src/agent-brain/planning-step.ts` + `intent-schema.ts` + `bridge/intent-bridge.ts`）

1. `intent-schema.ts` 新增一个 `AgentIntent` 变体（在 SA-3 "STABLE" 注释旁新增变体是既有先例——
   `buy`/`accept_quest`/`complete_quest` 都是后续阶段追加的）：
   ```ts
   z.object({ kind: z.literal("travel_to_map"), toMapId: z.string().min(1) }),
   ```
2. `bridge/intent-bridge.ts` 新增 `case "travel_to_map": return handleTravelToMap(intent, ctx);`：
   - 读 `ctx.characterId` 当前 `mapId`（`getCharacterMapId`）与 `worldManager.getMultiMapView()`。
   - 调用**纯函数** `resolveTravel({ view, currentMapId, toMapId: intent.toMapId, isControlled: true, viaPortal: true })`
     （`isControlled:true` 是本次调用自身的合法性声明，不查询/不放宽任何玩家接管状态——见本文件顶部
     "已确认的既有事实" §2 的既有先例说明）。
   - 成功 → 单事务内 `updateCharacterState(characterId, { mapId, location:"main_area", mainAreaPointId:null })`
     + `setCharacterPosition(characterId, landing.x, landing.y)`（镜像 `travel.ts` 路由的落库顺序）+
     `appendEvent({ type:"movement", data:{ from: prevMapId, to: toMapId, crossMap:true, reason:"plan_follow_cross_map" } })`。
   - 失败（`resolveTravel.ok===false`，如图不连通）→ `noop("travel_to_map", result.error)`，
     不落库不抛。
3. `planning-step.ts` 的 `planFollowMove`：evening 段解析前，先用
   `pickCrossMapEveningTarget(mapId, getCharacterIdsByMap(mapId).length<=1, adjacentIds, seed)`
   判定；命中 → 返回 `{ kind:"travel_to_map", toMapId }` 而非同图 `move_to`（仅 evening 段、仅孤岛判定
   命中时触发；其余段/非孤岛 NPC 路径逐字节不变）。`adjacentIds` 从
   `worldManager.getMultiMapView().mapGraph` 过滤 `fromMapId===mapId` 得到。跨图失败（bridge 返回
   no-op）→ 调用方保留原有 STAY-IN-AREA 回退（`stayInAreaMove`），不产生二次尝试风暴。

**验收 WX-PLAN-AC-015**：
- 纯函数 `pickCrossMapEveningTarget`：非孤岛 → 恒 `null`；孤岛但无相邻图 → 恒 `null`；孤岛+有相邻图
  → 确定性选中候选之一（同输入同输出，逐字节断言）。
- 端到端（`output/worlds/structure-play` 实跑）：`WX_AGENT_BRAIN=1` 跑 2 游戏日，
  `npc_5`（苏姐）或 `npc_6`（铁锤）至少一次 `character_states.map_id` 变为 `cell_0_0`，且
  之后在 `cell_0_0` 与 `npc_1`/`npc_2` 之间产生 ≥1 条 `dialogue` 事件
  （覆盖 `test/plan-density.test.ts:160-179` 当前记录的 "known gap"——本测试文件里对应的
  "known gap" 断言需要同步更新为"不再是 0"，见下方"允许修改路径"）。
- 跨图失败路径（构造断开的 `mapGraph`）→ NPC 保持原图 STAY-IN-AREA 行为，不抛、不产生 `travel_to_map`
  死循环重试（同一 tick 内只尝试一次）。
- 门控关：`travel_to_map` intent 从不产生（`stepAiBrain` 早返回），孤岛 NPC 的 `mapId` 永不因本规格
  变化。
- 测试 `test/plan-cross-map-convergence.test.ts` 全过。

映射测试：**WX-PLAN-TEST-015**（`test/plan-cross-map-convergence.test.ts`）

## 3. 仇人加价接线（`WX-ECON-REQ-012`）

### 3.1 目标

`core/relationship.ts` 的 `priceModifier(label)`（仇人 +30%，其余 0）已导出但未消费。方案 §4.3：
"物价（仇人 +30%，走现有声望-价格通道）"。

### 3.2 接线（`server/src/core/economy.ts`，`resolveBuy` 单一改点）

```ts
export interface ResolveBuyParams {
  // ...既有字段不变...
  /** WX-ECON-REQ-012：买家对卖家关系标签的物价修正（如"仇人"+0.3）；缺省/0 → 单价不变。
   *  由调用方读取 relationship-store 传入（本模块零 IO，不直接查库/查关系）。 */
  relationshipPriceModifier?: number;
}
```

```ts
// resolveBuy 内，effectiveUnitPrice 计算处：
const reputationAdjusted = adjustUnitPrice(good.unitPrice, params.reputationScore ?? 0);
const relMod = params.relationshipPriceModifier ?? 0;
const effectiveUnitPrice = Math.max(1, Math.round(reputationAdjusted * (1 + relMod)));
```

**顺序**：先声望 factor（`[0.6,1.4]` 钳制），再叠加关系 modifier（`* (1+relMod)`，无独立钳制——
`priceModifier` 值域已知只有 `0`/`0.3` 两态，不会失控；未来若扩大值域需在 `relationship.ts` 侧自行钳制，
本模块只做乘法组合，不重复造钳制逻辑）。`relationshipPriceModifier` 缺省/`0` → 结果与现状
（只有声望调价）逐字节相同，**不改变 3 个既有调用点在不传新参时的行为**。

### 3.3 调用点（三选一或多选，最小改动）

`agent-brain/bridge/intent-bridge.ts` 的 `handleBuy`（brain 驱动的 NPC 间/NPC 对玩家购买路径，
本规格允许修改的 planning/bridge 相邻文件）新增：

```ts
relationshipPriceModifier: (() => {
  try { return priceModifier(getRelationship(npcId, characterId).label as RelationshipLabel); }
  catch { return 0; }
})(),
```

`server/src/api/routes/economy.ts` 的 `POST /api/buy`（玩家购买路径）同样叠加——纳入本规格允许路径
（经济定价模块，任务简报明确"经济定价应用声望 factor 的同一处"，且该文件不在禁区列表）。
`services/needs-ai.ts` 的 NPC 自主购买路径同样叠加（三处保持一致，NPC 间的仇恨关系在任何购买路径下
都生效，不出现"AI 内部购买不涨价、玩家购买才涨价"的不一致）。

**验收 WX-ECON-AC-012**：
- `resolveBuy` 纯函数：`relationshipPriceModifier` 缺省/`0` → `effectiveUnitPrice` 与不传该参数时
  完全相同（现状回归断言）。
- `relationshipPriceModifier=0.3`（仇人）→ `effectiveUnitPrice = round(声望调价后单价 * 1.3)`
  （构造声望=0 的简单案例：`basePrice=100` → 声望调价后仍 100 → 仇人加价后 130，逐值断言）。
- 端到端：构造 `seller` 对 `buyer` 关系标签为 `"仇人"`（走 `relationship-store` 的
  `bumpRelationship`/`setLabel` 既有 API 或直接构造行）→ 经 `handleBuy`/`POST /api/buy` 购买 →
  实付总价比同条件非仇人关系高 30%（钳制到最近整数单价的量化误差 ≤1 gold/单位）。
- 非仇人标签（陌生人/熟人/朋友/恋人/出生固定标签）→ `relationshipPriceModifier` 恒 `0`，价格不变。
- 门控关：`WX_AGENT_BRAIN` 非 `"1"` 时 `handleBuy` 路径本就不可达（`stepAiBrain` 早返回）；
  `POST /api/buy`（玩家路径）**不受 `WX_AGENT_BRAIN` 门控**（关系系统数值本身在 spec/020 里就是
  常驻计算，只是消费方新增）——测试须覆盖"即使 `WX_AGENT_BRAIN` 关闭，玩家向仇人 NPC 购买依然涨价"
  这一属于**关系系统而非导演系统**的既有行为边界（不是本规格新增门控，是复用 spec/020 的既有门控
  语义——relationship-store 的数值累积走 `WX_AGENT_BRAIN` 门控的 `relationship-listener`，但**读取
  已存在的关系行**用于定价不需要门控，正如 `getReputation` 读取声望定价也不需要额外门控一样）。
- 测试 `test/economy-relationship-price.test.ts` 全过。

映射测试：**WX-ECON-TEST-012**（`test/economy-relationship-price.test.ts`）

## 4. 允许修改路径

- `server/src/simulation/director-seeds.ts`（新）、`server/src/simulation/director.ts`（新）
- `server/src/simulation/simulation-engine.ts`（仅 §1.3 描述的最小接线：一个 `if` 块 + 一次
  `maybeDirect` 调用 + import 语句，不改动其余任何行为）
- `server/src/agent-brain/planning/**`（新增 `cross-map.ts`；`world-resolver.ts`/`types.ts` 若需要
  暴露 `adjacentMapIds`/isolation 判定的最小 facade 扩展）
- `server/src/agent-brain/planning-step.ts`（§2.3 接线）
- `server/src/agent-brain/intent-schema.ts`（新增 `travel_to_map` 变体，追加式不改动既有变体）
- `server/src/agent-brain/bridge/intent-bridge.ts`（新增 `handleTravelToMap` + `handleBuy` 的
  `relationshipPriceModifier` 叠加）
- `server/src/core/economy.ts`（`resolveBuy` 新增可选参数）
- `server/src/api/routes/economy.ts`（`POST /api/buy` 叠加 `relationshipPriceModifier`，只读导入
  `priceModifier`/`getRelationship`）
- `server/src/services/needs-ai.ts`（NPC 自主购买路径同样叠加）
- `test/**`（新增/更新测试，含 `test/plan-density.test.ts` 的"known gap"断言更新为"已收口"、
  `test/helpers/multimap-world.ts` 若需要补充可选 `mapGraph` 参数）
- `spec/023-living-town-director.md`（本文件）

## 5. 禁止修改路径

- `server/src/index.ts`（新路由/新引导逻辑如有，注册行留待汇报，由允许改动的代理接线；本规格
  预期不新增 HTTP 路由，仅内部模块，通常不触及此文件，但一旦触及仍遵守此禁令）
- `server/src/api/routes/god.ts`（导演系统"复用其内部机制"通过直接调用
  `eventStore`/`memoryManager` 等底层原语实现，不改动/不重构 god.ts 本身）
- `server/src/simulation/dialogue-generator.ts`
- `server/src/simulation/relationship-listener.ts` / `server/src/core/relationship.ts`
  （实验代理在改；本规格只读导入 `priceModifier`/`RelationshipLabel` 类型）
- `server/src/store/relationship-store.ts` 的既有导出签名不得变更（只读调用 `getRelationship`，
  不修改此文件；如确需变更需另开规格并与并行代理协调）
- `server/src/core/map-travel.ts` / `server/src/api/routes/travel.ts`（跨图移动复用其
  **既有纯函数 `resolveTravel`**，不修改这两个文件的任何一行——`test/travel.test.ts`/
  `test/travel-landing.test.ts` 的既有断言必须全部继续通过）
- `client/**`
- `harness/requirement-traceability.json`（待加条目写进汇报，不直接改）
