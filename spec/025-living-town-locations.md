# spec/025 — 活小镇 地点语义层（个人归属 + 作息分散 + 常识记忆播种）

- 状态：approved → 实现中
- 关联：`docs/living-town-plan.md`、`spec/016`（作息层/PlaceResolver 先例）、`spec/019`（`WX-PLAN-REQ-011~014` 命名锚点 + 汇聚窗口先例）、`spec/023`（`WX-PLAN-REQ-015` 跨图汇聚，本 spec 不改其行为）、`harness/requirement-traceability.json`
- 前置：活小镇第一/二/三步（`spec/016,018,019,020,021,022,023,024`）已在工作树落地，门禁 exit 0。
- 范围：`server/src/core/locations.ts`（新）、`server/src/agent-brain/planning/**`、`server/src/types/character.ts`（新增可选字段）、`server/src/utils/config-loader.ts`（透传新增字段）、`output/worlds/structure-play/config/`（`locations.json` 新建、`characters/*.json` 加字段、`world.json` 补新增 `mainAreaPoints`）、`test/`。
- 红线沿用：
  - `WX-SEC-REQ-001`——本 spec 不引入任何 LLM 直接改权威状态的路径；地点卡是纯只读配置数据，归属绑定是确定性规则解析（`resolveWithGraph`/`buildDailyTemplate`），常识记忆播种是确定性模板文本，均不经 LLM。
  - **离线可验证**：`npm run verify` 无 key 无外网全绱；新增/改动测试零随机、零挂钟（座标/文案全部确定性）。
  - **门控**：常识记忆播种仅在 `WX_AGENT_BRAIN==="1"` 时执行（镜像既有 `agent-brain/**` 全体门控约定）；门控关时 `locations.ts` 的加载器/解析器本身仍可被单测（纯函数、不依赖门控），但播种动作、归属驱动的作息分散只在 stepAiBrain 路径内发生，因此门控关时对基线世界字节零影响（`stepAiBrain` 从不被调用）。
  - **向后兼容**：`locations.json` 缺失 → 空列表，不报错（`WX-LOC-AC-001.5`）；`characters/*.json` 缺 `homePointId`/`workPointId` → 落回既有行为（`anchorPointId`/zone 兜底，`WX-LOC-AC-003.3`）。
  - 不改禁区：`server/src/index.ts`、`llm/prompt-builder.ts`、`server/src/simulation/dialogue-generator.ts`、`configs/prompts/**`、`client/**`、`server/src/simulation/simulation-engine.ts`、`harness/requirement-traceability.json`（条目写任务汇报）。

## 0. 背景

活小镇一~三步已经跑起来「作息 → 碰面 → 对话 → 八卦 → 关系 → 演出」的社会机器，但两条真实体验缺口被用户实测指出：

1. **NPC 扎堆**：6 个 NPC 里同图的两两目前初始都 spawn 在同一个 `point_0`（如 `cell_0_0` 的老周/小蕾都在 (512,512)），且 `world-resolver.ts` 的 `home` 缺乏专属点位——夜里“回家睡觉”落到跟白天工作/闲逛一样的公共锚点池，看起来像没有家。
2. **NPC 不知道"这是哪、干什么用的"**：`mainAreaPoints` 只是坐标 + 一个名字（如"酒吧"），没有语义卡片告诉 NPC/对话系统"这是老周的酒吧，喝酒聚餐打听消息的地方"。

本 spec 交付：地点语义卡数据层 + 加载器 + 归属绑定（home/work）+ 作息分散（收窄汇聚窗口）+ 一次性常识记忆播种 + 计划事件带地名。**不改对话生成本身**（`dialogue-generator.ts`/`prompt-builder.ts` 是另一个代理的地盘），只提供 `resolveLocationCardAt` 作为其未来消费的只读接口。

## 1. 地点语义卡（WX-LOC-REQ-001）

### WX-LOC-REQ-001 地点语义卡数据契约 + 加载器 + 查询纯函数
**状态：** approved
**描述：** 新文件 `<worldDir>/config/locations.json`：数组，每条 `LocationCard`：
```ts
interface LocationCard {
  id: string;              // 全局唯一，如 "loc_bar_npc1"
  name: string;             // 中文人类可读名，如 "老周酒吧"
  kind: LocationKind;        // "bar" | "market" | "dock" | "shipyard" | "home" | "clinic" | "street" | "workshop" | "berth"
  purpose: string;           // 一句功能描述，如 "喝酒聚餐、打听消息的地方"
  owner?: string | null;     // 可空，指向 npcId（家/私人工作地才有 owner）
  openHours: Period[];       // 对齐 planning 五段制的时段数组（"morning"|"midday"|"afternoon"|"evening"|"night"）；home 通常为 ["night"] 或空（恒开）
  mapId: string;             // 所属图 id
  x: number;
  y: number;
}
```
新模块 `server/src/core/locations.ts`：
- `loadLocationCards(worldDir: string): LocationCard[]`——读 `<worldDir>/config/locations.json`；文件不存在 → 返回 `[]`（不报错，不 throw）；文件存在但 JSON 损坏/非数组 → 返回 `[]` 并 `console.warn`（不 throw，镜像既有 config-loader 防御风格）。**校验**（对每条逐一校验，不合规的单条被跳过而非整体失败）：`id`/`name`/`kind`/`purpose`/`mapId` 均为非空字符串；`x`/`y` 为有限数字；`openHours` 为 `Period` 枚举子集数组（非法值被过滤，不整体丢弃该卡）；`kind` 属于枚举集合（非法值兜底为 `"street"`）。**坐标可走性校验**：给定 `worldSize`/`walkableGridPath`（调用方注入，通常来自 `WorldManager.getMapById(mapId)`），非可走坐标的卡片被跳过并 `console.warn`（不 throw）——校验函数 `validateLocationCard(card, isWalkable: (x,y)=>boolean): boolean` 独立导出，供加载器与单测复用。**mapId 存在性校验**：调用方传入 `knownMapIds: Set<string>`，`mapId` 不在集合内的卡片被跳过。
- `resolveLocationCardAt(cards: LocationCard[], mapId: string, x: number, y: number, radiusPx: number): LocationCard | null`——纯函数：在 `cards` 中找同 `mapId` 且欧氏距离 `<= radiusPx` 的卡片，多个命中时取**最近**的一个（并列时取 `id` 字典序最小，确定性）；无命中 → `null`。给对话注入使用的**唯一读接口**（本 spec 只导出，不接线到 prompt-builder）。
- `locationsByOwner(cards: LocationCard[], npcId: string): LocationCard[]`——纯函数：`owner === npcId` 的卡片（保序，稳定）。
- `locationsByKind(cards: LocationCard[], kind: LocationKind): LocationCard[]`——纯函数：`kind` 匹配的卡片（保序）。

**验收：**
- WX-LOC-AC-001.1：`loadLocationCards` 对合法 5 条数据返回 5 条同构对象，字段值逐一断言。
- WX-LOC-AC-001.2：文件不存在 → 返回 `[]`，不抛异常。
- WX-LOC-AC-001.3：JSON 数组中混入一条缺 `name` 的非法条目 → 该条被跳过，其余合法条目正常返回（数组长度 = 合法条目数）。
- WX-LOC-AC-001.4：`validateLocationCard` 对不可走坐标返回 `false`（表驱动：可走/不可走各至少 2 组）。
- WX-LOC-AC-001.5：`mapId` 不在 `knownMapIds` → 该条被跳过。
- WX-LOC-AC-001.6：`resolveLocationCardAt`：同图内距离 `<=radiusPx` 的最近一条命中；跨图（`mapId` 不同）永不命中；并列距离按 id 字典序确定性打破平局（构造两条等距卡片验证）；半径外 → `null`。
- WX-LOC-AC-001.7：`locationsByOwner`/`locationsByKind` 对 6-NPC 12-地点的表驱动样例逐值断言。
**测试映射：** WX-LOC-TEST-001（`test/locations.test.ts`）

## 2. structure-play 世界数据（WX-LOC-REQ-002）

### WX-LOC-REQ-002 六个 NPC 的家 + 工作地地点卡 + 世界锚点补齐
**状态：** approved
**描述：** 新建 `output/worlds/structure-play/config/locations.json`：覆盖 6 个 NPC 的工作地 + 每人一个家 + 保留既有公共点（市场/夜市/街口/茶室/桥头）。工作地优先复用既有 `mainAreaPoints`（老周@`point_0`/酒吧、陈叔@`point_0`/码头、苏姐@`point_0`/夜市、铁锤@`point_0`/船坞），**新增 2 个工作点**（小蕾的改装间、阿海的泊位——现状里这两人与同图同事共享 `point_0`，语义上需要独立工位）+ **新增 6 个家庭点**（每人一个，散落四图，逐个用 `05-walkable-grid.json` 验证可走 + 经 BFS 与该图 `point_0` 连通）。`world.json` 的 `mainAreaPoints` 同步补齐新增的 2 个工作点 + 6 个家庭点（**既有 3×4=12 个点不动、不改坐标**，仅追加）。改动前对 `world.json`、`characters/npc_1.json`~`npc_6.json` 各自留 `.bak` 备份（原样字节拷贝）。

**新增点位表（全部已用 BFS 验证与本图 `point_0` 连通、`05-walkable-grid.json` 逐格确认可走）。** `mainAreaPoints.id` 按既有约定图内局部唯一（沿用 `point_3` 续号）；`locations.json` 的卡片 `id` 按本 spec 约定**全局唯一**（对复用既有 `point_0`~`point_2` 的公共点加 `mapId` 前缀，如 `cell_0_0_point_0`，新增点直接沿用 `mainAreaPoints` 的局部 id 加前缀，如 `cell_0_0_point_3`；家庭点 `home_npc_*` 本身已全局唯一，不加前缀）：

| mainAreaPoints.id（图内局部） | locations.json id（全局唯一） | name | kind | mapId | x,y | owner |
|---|---|---|---|---|---|---|
| `point_3` | `cell_0_0_point_3` | 小蕾改装间 | workshop | cell_0_0 | 488,456 | npc_2 |
| `point_3` | `cell_1_0_point_3` | 阿海泊位 | berth | cell_1_0 | 536,568 | npc_4 |
| `home_npc_1` | `home_npc_1` | 老周的家 | home | cell_0_0 | 872,872 | npc_1 |
| `home_npc_2` | `home_npc_2` | 小蕾的家 | home | cell_0_0 | 168,152 | npc_2 |
| `home_npc_3` | `home_npc_3` | 陈叔的家 | home | cell_1_0 | 152,872 | npc_3 |
| `home_npc_4` | `home_npc_4` | 阿海的家 | home | cell_1_0 | 712,152 | npc_4 |
| `home_npc_5` | `home_npc_5` | 苏姐的家 | home | cell_0_1 | 152,872 | npc_5 |
| `home_npc_6` | `home_npc_6` | 铁锤的家 | home | cell_1_1 | 152,776 | npc_6 |

`locations.json` 额外收录既有 12 个公共点（`kind` 归类：酒吧→bar、市场/夜市→market、码头→dock、船坞→shipyard、街口/桥头/茶室→street）+ 上表 8 条（6 家 + 2 新工位）= 20 条，`purpose` 为一句中文功能描述（如老周酒吧："喝酒聚餐、打听消息的地方，店主是老周"）。

**验收：**
- WX-LOC-AC-002.1：`locations.json` 校验后（`loadLocationCards`）返回 20 条，6 个 `kind==="home"` 且各 `owner` 覆盖全部 6 个 npcId 且互不相同。
- WX-LOC-AC-002.2：`locationsByOwner(cards, npcId)` 对每个 npcId 返回恰好 1 条 `kind==="home"` + 恰好 1 条工作地卡片（老周→酒吧、苏姐→夜市摊、陈叔→码头调度室、阿海→泊位、小蕾→改装间、铁锤→船坞）。
- WX-LOC-AC-002.3：所有新增点位坐标经 `validateLocationCard`（真实 `05-walkable-grid.json` + `worldSize`）返回 `true`（回归性单测：直接加载 structure-play 真实文件校验，避免未来图重生成后失配却未被发现）。
- WX-LOC-AC-002.4：`world.json` 新增的 `mainAreaPoints` 条目（`point_3`×2 + 6 个 `home_npc_*`）与既有 12 个点坐标逐一比对未被修改（diff 只有追加，无删除/无坐标改动）。
- WX-LOC-AC-002.5：`.bak` 文件（`world.json.bak.<改动前>` 或等价命名，取决于既有 `world.json.bak` 是否已被占用——若已存在则用 `world.json.bak2`）与原文件内容逐字节一致于改动前快照（人工核实 + 记录于任务汇报，非自动化测试）。
**测试映射：** WX-LOC-TEST-002（`test/locations.test.ts` 内 structure-play 真实数据回归用例）

## 3. NPC 归属绑定（WX-LOC-REQ-003）

### WX-LOC-REQ-003 CharacterProfile 新增 homePointId/workPointId + 归属驱动的 PlaceResolver
**状态：** approved
**描述：** `server/src/types/character.ts` 的 `CharacterProfile` 新增两个可选字段：`homePointId?: string | null`、`workPointId?: string | null`（向后兼容，缺省 `undefined`）。`server/src/utils/config-loader.ts` 的 `normalizeCharacterProfile` 透传：`raw.homePointId`/`raw.workPointId` 若为非空字符串则保留，否则为 `undefined`（不臆造默认值）。`characters/npc_1.json`~`npc_6.json` 各自加上对应字段（值 = 上表新增点位 id / 既有 `point_0`）。

`server/src/agent-brain/planning/world-resolver.ts` 的 `NpcResolveContext` 新增 `homePointId?: string | null`、`workPointId?: string | null`（沿用既有 `anchorPointId` 的可选字段风格）。`resolveWithGraph` 的解析顺序变为：
1. `kind==="work"` 且 `ctx.workPointId` 命中图中某点 → 直接短路到该点（新增，优先级在既有 `anchorPointId` 短路**之前**——`workPointId` 是显式的职业归属，比运行时瞬时锚点更权威；`anchorPointId` 短路保留作为 `workPointId` 缺失时的向后兼容兜底）。
2. `kind==="home"` 且 `ctx.homePointId` 命中图中某点 → 直接短路到该点（新增——**这是本 spec 的核心修复**：`home` 此前完全没有归属概念，只能落到 zone 兜底池，现在有专属家）。
3. 其余分支（语义名字匹配、zone 兜底）**不变**，作为 `workPointId`/`homePointId` 缺失或未命中图内点位时的向后兼容路径。

`server/src/agent-brain/planning-step.ts` 的 `ensureDailyPlan` 在构造 `makePlaceResolver` 的 ctx 时，新增从 `profile`（`charLike.getProfile(characterId)`）读取 `homePointId`/`workPointId` 并传入（既有 `anchorPointId` 读取不变）。

**验收：**
- WX-LOC-AC-003.1：`normalizeCharacterProfile` 对含 `homePointId`/`workPointId` 字符串字段的原始 JSON 正确透传；缺失时字段为 `undefined`（不是 `null`，不是空字符串）。
- WX-LOC-AC-003.2（纯函数，`world-resolver.ts`）：`resolve("home", seed)` 在 `ctx.homePointId` 命中图中某点时，**任意 seed、任意 npcSeed** 恒返回该点（不受 seed 扰动，镜像既有 `anchorPointId` 对 `work` 的短路测试模式）；`resolve("work", seed)` 同理对 `workPointId` 恒定命中，且优先级高于 `anchorPointId`（构造二者都存在但不同的 ctx，断言结果 = `workPointId` 对应点）。
- WX-LOC-AC-003.3（向后兼容）：`homePointId`/`workPointId` 均为 `undefined`（旧档案）→ `resolve("home"/"work", seed)` 行为与 spec/019 既有测试完全一致（复用 `test/plan-resolver.test.ts` 既有断言，零回归）。
- WX-LOC-AC-003.4：`homePointId` 指向图中不存在的点 id → 静默落回 zone 兜底（不 throw、不返回 `null`）。
- WX-LOC-AC-003.5（端到端）：6 个 NPC 用真实 `output/worlds/structure-play` 世界跑 `ensureDailyPlan`，night 段解析出的 `place.pointId` 与该 NPC 在 `locations.json` 中的家一致（6 个断言）。
**测试映射：** WX-LOC-TEST-003（`test/locations-resolver.test.ts`、`test/plan-resolver.test.ts` 新增用例）

## 4. 作息分散（WX-LOC-REQ-004，核心）

### WX-LOC-REQ-004 五段制模板改为归属驱动 + 收窄汇聚窗口
**状态：** approved
**描述：** `templates.ts` 的 `night` 段（全部 6 个 bucket）目标从模糊的 "home"（此前落到 zone 兜底池、无专属坐标）**变为**归属驱动的 `home`（现在有 `workPointId`/`homePointId` 短路，第 3 节生效后天然获得专属坐标——本节不改 `placeKind`，改的是 evening 段的汇聚概率）。

**汇聚窗口收窄**（spec/019 `WX-PLAN-REQ-013` 的"每晚全员去酒吧/每天中午全员去市场"改为**按 NPC+日概率化**，收窄而非天天必然）：
新增纯函数 `shouldConverge(characterId: string, gameDay: number, worldSeed: number | string, probability: number): boolean`（`server/src/agent-brain/planning/convergence.ts`，新文件）：用 `hashString` 对 `(worldSeed, characterId, gameDay, "converge")` 组合确定性映射到 `[0,1)`，`< probability` 则今天走汇聚（去酒吧/去市场闲逛），否则**回自己的 `workPointId`/`homePointId` 收工/在家**（bartender/vendor 自身 evening 段本就是 `work`/`open_shop`，不受影响——这条规则只作用于**非本职**的"顺路社交"段，即 spec/019 REQ-013 改写的 foreman/mechanic/boatman/generic 四类 evening/midday 段）。`CONVERGENCE_PROBABILITY = 0.5`（常量导出，非硬编码魔数）——即约一半的日子四类 NPC 会去酒吧/市场社交，另一半径直回家/继续手头活，量化打破"每天必然扎堆"。

`buildDailyTemplate`/`buildPlan` 的调用点（`planner.ts`/`planning-step.ts`）新增：当 `shouldConverge` 为 `false` 时，evening 段的 `placeKind` 由 `"public"`（酒吧兜底）**改写**为 `"home"`（回家）、`activityTag` 改写为 `"rest"`；midday 段的 `placeKind` 由 `"market"` 改写为 `"work"`（留在工位，不去市场），`activityTag` 改写为 `"work"`。改写只发生在**四类顺路社交 bucket**（foreman/mechanic/boatman/generic），bartender/vendor 的 evening/midday **永不改写**（他们本职就在那——`shouldConverge` 对这两个 bucket 直接返回既有行为，不参与概率判定，镜像 REQ-013 对这两个 bucket "保持自身身份不折叠"的既有设计取舍）。

**验收（全部量化）：**
- WX-LOC-AC-004.1：`shouldConverge` 纯函数：同 `(characterId, gameDay, worldSeed)` 两次调用返回相同布尔值（确定性）；扫描 `gameDay` 1..30，命中率在 `[0.3, 0.7]` 区间（`probability=0.5` 附近的统计容差，样本量 30 天）；`probability=0`/`probability=1` 分别恒 `false`/恒 `true`（边界值）。
- WX-LOC-AC-004.2：`buildDailyTemplate("船坞工头"/"改装技师"/"驳船船工"/某杂役, seed)` 在 `shouldConverge===false` 的日子里，evening 段 `placeKind==="home"`、`activityTag==="rest"`；`shouldConverge===true` 的日子里保持 spec/019 既有行为（`placeKind==="public"`）。
- WX-LOC-AC-004.3：bartender（老周）与 vendor（苏姐）的 evening/midday 段在**任何** `gameDay`/`shouldConverge` 结果下都保持既有 `placeKind`（`"work"`）与 `activityTag`（`"open_shop"`）不变（不受本节改写影响，回归断言）。
- WX-LOC-AC-004.4（端到端确定性 2 游戏日 + 6 NPC 位置分布，真实 structure-play 世界 + 真实 walkable 数据）：
  **如实说明（写 spec 时未预见、实现中发现并记录的结构性事实）**：structure-play 的 `scene.json`（`sceneType:"open"`、`startTime:"08:00"`、`tickDurationMinutes:15`、无 `maxTicks`）解析为**每游戏日固定 48 tick**（`config-loader.ts` 对无显式 `maxTicks` 的 open 场景取 12 小时，08:00→20:00），而 `period.ts` 的 `night` 段定义为 22:00 起——**在这个世界的每日周期内，"night" 段结构性地永不到达**（一天在 19:45 结束、下一天从 08:00 重开，从未跨过 22:00）。这不是本 spec 引入的缺陷，是 structure-play 场景配置与既有 `period.ts` 五段制的既存事实（本 spec 未改 `scene.json`/`period.ts`，不在允许修改路径内）。因此本 AC 的"各回各家"验收改为在**该世界实际可达的最晚段（evening 段末尾，tick 44–47）**验证，语义等价（"一天快结束时，非当值 NPC 已经各回各家/各在各岗"）：
  - **evening 段末尾（tick 44–47）**：对 `shouldConverge===false` 的可分散 bucket（foreman/mechanic/boatman/generic）NPC，其位置与自己的 `homePointId` 对应地点卡坐标一致（已回家）；bartender/vendor 仍在自己工位（未改写，既有行为）；6 人两两欧氏距离在**各自同图内**均 `>200px`（各回各家/各在各岗、不扎堆，跨图按不计入"过近"判定处理）；
  - **白天（work 段）**：苏姐（npc_5）与其夜市摊工位（`locations.json` 中 `owner==="npc_5"` 的工作卡）距离 `<=150px`；陈叔（npc_3）与其码头调度室工位距离 `<=150px`；
  - **酒吧汇聚窗口内**（`shouldConverge` 为 true 的 evening 段所在游戏日）：至少 2 人与老周酒吧点位距离 `<=200px`（测试固定选用已知产生 `shouldConverge===true` 的 `gameDay`，对该 worldSeed 逐日扫描确定，非碰运气，扫描记录见任务汇报）。
- WX-LOC-AC-004.5：`test/plan-convergence.test.ts` 既有 AC-013.1~013.3（"任意日全员必然汇聚同一锚点"）与本节"收窄"矛盾，**realign** 为"`shouldConverge===true` 的日子里汇聚成立"（不删除断言，改写前置条件，见 §6 说明）。
**测试映射：** WX-LOC-TEST-004（`test/convergence-probability.test.ts` 新、`test/plan-convergence.test.ts` realign、`test/locations-dispersion.test.ts` 新——端到端位置分布）

## 5. 常识记忆播种（WX-LOC-REQ-005）

### WX-LOC-REQ-005 一次性小镇常识记忆播种（门控 WX_AGENT_BRAIN）
**状态：** approved
**描述：** 新函数 `seedTownCommonSense(characterId: string, cards: LocationCard[], memoryManager: MemoryManager, homePointId: string | null | undefined): number`（`server/src/core/locations.ts`）：对每个**非该 NPC 的家**的地点卡（`cards.filter(c => c.id !== homePointId)`，即所有公共/他人地点，恒定顺序：按 `id` 字典序排序后遍历，确定性），若该 NPC 尚未有 `tags` 含 `"town_common_sense"` 且 `relatedLocation` 等于该卡 `id` 的记忆（复用既有 `memoryStore.countMemoriesByTag` 模式做**去重前置检查**：先查该 NPC 的 `town_common_sense` 记忆总数，若 `>= cards.length - 1`（已播满）直接返回 `0`，否则逐条用 `hasMemory`-等价的按 `relatedLocation`+`tag` 精确检查跳过已播种的单条，未播种的调用 `memoryManager.addMemory` 写入：`type:"observation"`、`content: "【${card.name}】是${card.purpose}"`（如"【老周酒吧】是喝酒聚餐、打听消息的地方，店主是老周"——`purpose` 若已包含店主信息则不重复拼接 owner，纯文本模板拼接，非 LLM）、`importance: 3`、`tags: ["town_common_sense"]`、`relatedLocation: card.id`），返回本次实际写入条数。

**调用时机**：镜像 `relationships.ts` 的 `ensureSeeded` 模式——新增 `server/src/agent-brain/planning-step.ts`（或新增极小的 `server/src/agent-brain/town-knowledge.ts` 编排文件，避免膨胀 planning-step 职责）内的模块级 `seededTownKnowledgeForWorldDir` 缓存 + `ensureTownCommonSenseSeeded(wm, cm)` 函数，在 `ensureDailyPlan` 首次为某 NPC 生成计划前调用一次（`WX_AGENT_BRAIN` 门控内，`stepAiBrain` 路径天然满足；门控关时此函数从不被调用）。每个 NPC 独立幂等（`seedTownCommonSense` 内部按 NPC 去重，不依赖调用时机的模块级 world 级缓存做强保证，双重防御：即使调用点意外被触发两次，记忆本身也不会重复写入）。

**验收：**
- WX-LOC-AC-005.1：对一个全新 NPC + 19 条非家地点卡（20 条减自己的家）调用 `seedTownCommonSense` → 返回 19，NPC 记忆库新增 19 条 `tags` 含 `"town_common_sense"` 的 `observation` 记忆，`content` 文本逐条断言（如老周酒吧一条精确匹配预期字符串）。
- WX-LOC-AC-005.2（去重）：对同一 NPC **再次**调用 `seedTownCommonSense` → 返回 `0`，记忆库条数不变（幂等）。
- WX-LOC-AC-005.3：`importance` 恒为 `3`，`relatedLocation` 恒等于对应卡片 `id`（表驱动逐条断言）。
- WX-LOC-AC-005.4（门控）：`WX_AGENT_BRAIN` 非 `"1"` 时，跑若干 tick 后任何 NPC 的记忆库中 `town_common_sense` 记忆数为 `0`（`ensureTownCommonSenseSeeded` 从未被调用，因为 `stepAiBrain` 提前返回）。
- WX-LOC-AC-005.5（门控开、端到端真实世界）：`WX_AGENT_BRAIN="1"` 跑 ≥1 tick 后，6 个 NPC 均已播种（每人 `town_common_sense` 记忆数 = 19，即除自己家以外的全部地点卡）。
**测试映射：** WX-LOC-TEST-005（`test/town-knowledge-seed.test.ts`）

## 6. 计划事件带地名（WX-LOC-REQ-006）

### WX-LOC-REQ-006 plan_segment 事件的 actionName 附带地点名
**状态：** approved
**描述：** `planning-step.ts` 的 `emitPlanSegmentEvents` 在构造 `action_start`/`action_end` 的 `data.actionName` 时，若该段 `place`（`ResolvedSegment.place`）能在 `locations.json` 中经 `resolveLocationCardAt`（精确匹配 `pointId` 对应坐标，半径给一个覆盖同点位的小容差如 `1px`，或直接按 `mapId`+坐标严格相等匹配，取决于实现便利性——两者对**同一批预先量好坐标的点位**行为等价，本 spec 选择坐标严格相等以避免半径带来的非确定性歧义）找到对应地点卡 → `actionName` 改写为 `"在${card.name}${原plan文案的动作部分}"`（如原 `"开门营业、招呼客人"` + 地点"酒吧老板" → `"在老周酒吧开门营业、招呼客人"`）；找不到对应卡片（如 wander 段或无 locations.json 的旧世界）→ **不改写**，`actionName` 保持原样（向后兼容，`WX-LOC-AC-006.3`）。

**验收：**
- WX-LOC-AC-006.1：老周（npc_1）evening 段（`place` 落在酒吧点位）产生的 `action_start` 事件 `data.actionName` 以 `"在老周酒吧"` 开头（字符串前缀断言）。
- WX-LOC-AC-006.2：日记组合（`diary-compose.ts`，只读消费既有 `action_start`/`action_end`，**本 spec 不改该文件**）的"作息节"文案因 `actionName` 变化而自然带上地点名（端到端断言：调用既有 `composeDiary` 函数，输出字符串包含"老周酒吧"）。
- WX-LOC-AC-006.3：无 `locations.json`（或坐标未命中任何卡片）的世界 → `actionName` 与 spec/016 既有行为逐字节相同（回归，复用 `test/plan-multimap.test.ts` 的既有断言场景）。
**测试映射：** WX-LOC-TEST-006（`test/plan-multimap.test.ts` 新增用例、`test/locations-diary.test.ts` 新）

## 7. 跨图返程 + 客场社交（WX-LOC-REQ-007，收口真机验收补充）

### WX-LOC-REQ-007 跨图返程（复用既有 travel 通道）+ 客场傍晚社交 + 到站唤醒
**状态：** approved（真机验收发现，收口补充）
**背景（真机 day-12 现场）**：3100 服连跳至 day12 清晨，6 个 NPC **全部**滞留 `cell_0_0`——spec/023 的傍晚跨图汇聚只有去程；本 spec 的 `homePointId`/`workPointId` 又是**图内局部 id**（每图都有 `point_0`），plan-follow/resolver 按当前图解析 → 人一旦跨图，第二天的计划在**错误的图**上重建，`workPointId` 静默匹配到**别人的建筑**（苏姐站在老周酒吧点、铁锤站在小蕾改装间），且永远没有回程 → 逐日单向沉积。修复后又暴露第二层问题：旅行者到站后已过唤醒边界（自由 tick 不跑 `decide()`），与酒吧里的居民**零对话**——去了也白去。

**描述**（四个联动子修复，全部在 `agent-brain/planning/**` + `planning-step.ts`，复用既有 `travel_to_map` intent 通道，不新建旅行系统）：
1. **返程**：`cross-map.ts` 新增纯函数 `pickCrossMapReturnHop(currentMapId, homeMapId, edges): string | null`——mapGraph 上 BFS 最短路的**第一跳**（邻居排序展开，确定性、无 seed、不 throw；已在家/无路径/homeMapId 缺失 → null）。`planFollowMove` 在 **morning/night 段**且当前图 ≠ 本人 `profile.mapId` 时产生 `{kind:"travel_to_map", toMapId:hop}`（evening 段刻意排除——晚上出门是 spec/023 特性，早上回不来才是 bug）。失败/单图世界 → null 落回现状。
2. **计划按图重建 + 客场归属抑制**：`PlanCacheEntry` 新增 `builtForMapId`/`homeMapId`；当前图 ≠ 计划构建图 → 当日重建（陈旧异图坐标不再被执行）。重建时若不在本人图上（`ctx.mapId !== profile.mapId`），**抑制** `homePointId`/`workPointId` 的短路匹配（防止图内局部 id 撞到别人的建筑——错楼 bug 的另一半）。
3. **客场傍晚社交**：`templates.ts` 新增纯函数 `applyAwayFromHomeOverride(template)`——客场重建的计划其 evening 段改写为 `public`/`socialize`（"出门在外，找个热闹地方坐坐"）；否则旅行者的职业语义会匹配目的图的同类建筑（真机：苏姐在 500px 外"照看"铁锤的船坞，社交为零）。经 `buildPlan`/`generateDailyPlan` 新可选参数 `awayFromHome` 接线（缺省 false 行为不变）。
4. **人气图优先 + 到站唤醒**：`pickCrossMapEveningTarget` 新增可选参数 `residentCounts`——提供时候选收窄到**居民数最多（>0）**的相邻图（去空图只是转移孤独，真机：两个孤岛 NPC 互换地图继续孤独；缺省不传 → 既有行为与既有纯函数测试字节不变）。`ensureDailyPlan` 的**同日换图重建**将 `nextWakeAbsTick` 置为当前 tick（到站立即 deliberate 一次，"到了新地方先看看"——沿用本文件已移植的 a16z 事件唤醒思想）；新的一天的计划保持既有下一边界唤醒不变。

**验收（全量化）：**
- WX-LOC-AC-007.1（纯函数）：`pickCrossMapReturnHop`——已在家 → null；相邻 → 直达；对角（2 跳）→ 确定性首跳（两次调用一致且 ∈ 最短路首跳集合）；无路径/空边表/homeMapId 缺失或空串 → null，永不 throw。
- WX-LOC-AC-007.2（端到端复现测试，**先写后修**）：真实 structure-play 跑 3 游戏日（文件 DB），第 2、3 天 tick 8（10:00）快照：6 个 NPC **全部**位于各自 `profile.mapId`（修复前失败：npc_5 滞留 cell_1_1）；且 2 游戏日内 npc_5/npc_6 至少一次 `crossMap` movement 事件（汇聚特性未被返程扼杀，反向防过修断言）。
- WX-LOC-AC-007.3（既有测试不破坏）：`test/plan-cross-map-convergence.test.ts` 的跨图+对话断言全过（到站唤醒后旅行者与酒吧居民产生对话）；门控关基线测试字节不变（新逻辑全部在 `stepAiBrain` 门控内）。
- WX-LOC-AC-007.4（分散性 realign）：AC-004.4 的"同图两两 >200px"放行**双方都在社交锚点（bar/street 卡）200px 内**的组合（旅行者贴着店主坐在酒吧里是特性不是扎堆），其余位置的反扎堆断言原样保留。
**测试映射：** WX-LOC-TEST-007（`test/locations-return-trip.test.ts` 新、`test/plan-cross-map-convergence.test.ts` 回归、`test/locations-dispersion.test.ts` realign）

## 接缝说明（本 spec 不做 / 留给其他代理）

1. 对话系统消费 `resolveLocationCardAt`：本 spec 只导出该纯函数 + 保证其正确性，**不接线**到 `prompt-builder.ts`/`dialogue-generator.ts`（禁区文件，世界观代理正在改，接线交由该代理完成）。签名与语义见 §1（`resolveLocationCardAt(cards, mapId, x, y, radiusPx): LocationCard | null`，最近优先、并列按 id 字典序、无命中返回 `null`，纯函数不抛异常）。
2. `WX-PLAN-REQ-015`（跨图汇聚，spec/023）的**触发条件与通道不变**：孤岛 NPC（苏姐/铁锤）的 evening 跨图检测在 `planFollowMove` 中于本节改写**之前**短路判定（`crossMapEveningIntent` 检查发生在 `decidePlanMove` 之前），顺序未动。§7（WX-LOC-REQ-007）在其**目的地选择**上叠加人气图优先（可选参数，缺省行为不变）并补齐返程——去程特性保留、只修"回不来"与"去了白去"。
3. 地点卡的"营业时间"（`openHours`）字段本 spec 只落数据 + 加载校验，**不接入**任何"未在营业时间内不可进入/不可交互"的门禁逻辑（超出本 spec 范围，字段为未来预留）。

## 证据要求（evidence/living-town-locations/）

`manifest.json`（command/cwd/utc/gitCommit/node/exitCode）+ `test-run-log.txt`（vitest 实跑输出）+ `verify-log.txt`（`npm run verify` 完整输出）+ `notes.md`（含：世界数据改动摘要、`.bak` 清单、convergence realign 理由、自验位置分布摘录）。

## 允许修改路径
- `server/src/core/locations.ts`（新）
- `server/src/agent-brain/planning/**`（`world-resolver.ts`/`planning-step.ts`/`templates.ts`/`planner.ts`/新增 `convergence.ts`）
- `server/src/agent-brain/town-knowledge.ts`（新，可选，播种编排）
- `server/src/types/character.ts`（仅新增 `homePointId?`/`workPointId?` 两个可选字段）
- `server/src/utils/config-loader.ts`（仅 `normalizeCharacterProfile` 透传新增字段）
- `output/worlds/structure-play/config/locations.json`（新）、`characters/*.json`（加字段）、`world.json`（追加 `mainAreaPoints`，既有点不动）+ 对应 `.bak`
- `test/`（新增 + 既有 `plan-*` 测试的必要 realign）
- `spec/025-living-town-locations.md`（本文件）
- `evidence/living-town-locations/`

## 禁止修改路径
- `server/src/index.ts`、`server/src/llm/prompt-builder.ts`、`server/src/simulation/dialogue-generator.ts`、`configs/prompts/**`、`client/**`、`server/src/simulation/simulation-engine.ts`
- `harness/requirement-traceability.json`（新增条目写任务汇报）
