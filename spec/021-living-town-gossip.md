# spec/021 — 活小镇 第二步之传播：八卦确定性化 + 溯源 + 扩散度量 + 防崩坏

- 状态：approved（规划）→ 实现中
- 关联：`docs/living-town-plan.md`（§4.4 传播、"防崩坏"相关条目）、`harness/requirement-traceability.json`
- 前置：Phase 0–16 已 verified；spec/018（WX-BRAIN-REQ-009~014，模型路由 + 记忆隔离）已在工作树完成，
  其 `WX-BRAIN-REQ-014` 验收注明「确定性八卦自动兜底属活小镇第二步」——本规格正是补上这一环。
- 共存约束：`server/src/simulation/dialogue-generator.ts` 已有 `WX_MEMORY_ISOLATION` 门控的按说话人分次
  turn prompt 路径（`isMemoryIsolationEnabled()`）。本规格新增的确定性八卦兜底挂在 `finalizeDialogueSession`
  →`applyFinalization`，与该门控路径**互不冲突**（isolation 只影响 turn 生成，不影响 finalize 的记忆写入），
  两个开关（`WX_MEMORY_ISOLATION` × `WX_AGENT_BRAIN`）四种组合都需测试覆盖。
- 红线：
  - `WX-SEC-REQ-001`——LLM 输出永不直接改权威状态；确定性兜底和溯源标签只影响「写什么记忆」，
    仍经既有 `memoryManager.addMemory` 持久化路径，不新增旁路。
  - **离线可验证**：`npm run verify` 全程无 key 无外网全绿；确定性兜底不发网络请求。
  - **确定性**：同一 `(worldSeed, 双方 characterId, gameDay)` 输入 → 兜底选中的记忆与生成的 hearsay 内容
    逐字节相同；不挂钟、不使用未播种 `Math.random`。
  - **向后兼容**：`MemoryEntry` 新增字段全部可选；旧记忆（无 `sourceCharacterId`/`viaCharacterId`/
    `generation`）读取/展示/检索均正常工作，不抛、不产生 undefined 級联错误。
  - 门控：新增确定性兜底路径默认关，仅 `WX_AGENT_BRAIN=1` 时启用；关闭时 `dialogue_finalize` 的
    baseline 行为（含既有 `baseline.json` 逐字节断言测试）不变。

## 0. 背景与目标

方案 §4.4：对话 finalize 时，在线 LLM 可生成鲜活 `hearsayGenerated`；但离线 / 快进档下 LLM 走
`offline-provider.ts` 的确定性占位（`dialogue_finalize` 恒返回空 `memoriesGenerated`/无
`hearsayGenerated`，见 `server/src/llm/offline-provider.ts:49-54`），因此离线世界里八卦永远不会自动产生。
本期补上**确定性兜底**：双方各挑一条「自己 importance 最高、对方尚未持有等价内容」的记忆，生成带溯源的
`hearsay` 记忆写入对方记忆库。同时给 hearsay 记忆结构加**溯源标签**（源头/直接告知者/代际），加固「听说」
措辞防幻觉当事实，加**近似复读检测**防止对话死循环，并新增**扩散度量只读端点** `GET /api/diffusion/:tag`。

## 1. 数据结构：`MemoryEntry` 溯源字段（向后兼容）

`server/src/types/character.ts` 的 `MemoryEntry` 新增三个**可选**字段：

```ts
export interface MemoryEntry {
  // ...既有字段不变...
  /** WX-GOSSIP-REQ-002：溯源——最初亲历此事的角色 id。旧记忆无此字段。 */
  sourceCharacterId?: string;
  /** WX-GOSSIP-REQ-002：直接告知当前持有者的角色 id（可能等于 sourceCharacterId，即一手转述）。 */
  viaCharacterId?: string;
  /** WX-GOSSIP-REQ-002：代际。0=源头亲历，1=第一手转述，2=再传……旧记忆无此字段。 */
  generation?: number;
}
```

DB 持久化：`server/src/store/db.ts` 的 `memories` 表新增 `source_character_id TEXT DEFAULT NULL`、
`via_character_id TEXT DEFAULT NULL`、`generation INTEGER DEFAULT NULL` 三列，走既有
`runMigrations()`（`PRAGMA table_info` 探测 + `ALTER TABLE ADD COLUMN`，镜像 `embedding` 列的加法）；
`server/src/store/memory-store.ts` 的 `rowToMemory`/`memoryToParams`/`INSERT_SQL`/`updateMemory` 相应扩展。
旧库缺列 → 迁移后为 `NULL` → 映射为 `undefined`，不抛。

## 2. Requirements

### WX-GOSSIP-REQ-001 确定性八卦兜底（对话 finalize）

新增纯函数模块 `server/src/agent-brain/memory/gossip.ts`：

- `pickGossipCandidate(myMemories, theirMemories): MemoryEntry | null`——从 `myMemories` 中选出
  **importance 最高**（并列时按 `id` 字典序稳定排序，保证确定性）且与 `theirMemories` 中任何一条
  **不构成"等价内容"**的记忆。等价判定 `isEquivalentContent(a, b)`：内容归一化（trim + 折叠空白 +
  转小写）后**完全相等**，或（a 已是 hearsay 且其 `content` 去除"听说/据说"前缀后与 b 归一化内容相等）——
  防止 A 把"B 转述给 A 的关于 B 自己的事"再传回给 B。
- `buildFallbackHearsay(params): { content, sourceCharacterId, viaCharacterId, generation } | null`：
  给定说话人 profile/id、听者 id、`pickGossipCandidate` 选出的记忆，产出待写入听者记忆库的 hearsay
  内容（已加"听说"前缀，见 REQ-003）与溯源三元组。找不到候选（对方已知晓一切/无记忆）→ 返回 `null`。
- `runDeterministicGossipExchange(params: { seed: number|string; gameDay: number; a: {id, memories}; b: {id, memories} })`
  ：双方各自调用一次 `buildFallbackHearsay`（seeded，见下），返回 `{ toA, toB }`（各自可能为 `null`）。
  纯函数、无 IO；**同输入 → 同输出**（不依赖调用顺序产生的 Map 遍历不确定性——候选排序内部已保证稳定）。
- 播种：`gossipSeed(worldSeed, aId, bId, gameDay) = FNV1a(\`${worldSeed}|${aId}|${bId}|${gameDay}\`)`，
  用于并列 importance 时的确定性打破平局（见 AC-001 第 3 条）；不引入 `Math.random`/挂钟。

**接线**：`server/src/simulation/dialogue-generator.ts` 的 `applyFinalization`——当
`isDeterministicGossipEnabled()`（`WX_AGENT_BRAIN==="1"`）且 LLM 未产出 `hearsayGenerated`（离线 /
`hearsayGenerated` 为空对象）时，调用 `runDeterministicGossipExchange`，把产出的 hearsay 写入对方记忆库
（复用既有 `memoryManager.addMemory({ type:"hearsay", sourceCharacterId, viaCharacterId, generation, ... })`
路径）。门控关闭时行为与现状逐字节一致（不调用、不产生额外记忆）。

**验收 WX-GOSSIP-AC-001**：
- `WX_AGENT_BRAIN` 未设置/非 `"1"` → `finalizeDialogueSession` 离线路径产生的记忆数与现状 baseline 一致
  （不新增 hearsay 记忆）。
- `WX_AGENT_BRAIN=1` + 离线（LLM 返回空 `hearsayGenerated`）+ 双方各自有≥1 条对方未持有的记忆 →
  finalize 后双方记忆库**各**新增 1 条 `type=hearsay` 记忆，`content` 含"听说"/"据说"前缀，
  `sourceCharacterId`/`viaCharacterId`/`generation` 均已填充。
- 同一对参与者、同一 `gameDay`、同一双方记忆快照，重复调用 `runDeterministicGossipExchange` → 逐字节
  相同输出（纯函数确定性）。
- 对方已持有等价内容（含同一事实的原始记忆或此前已传播过的 hearsay）→ 不重复生成（`pickGossipCandidate`
  返回 `null` 时不写入，且不抛）。
- 测试 `test/gossip-fallback.test.ts` 全过。

映射测试：**WX-GOSSIP-TEST-001**（`test/gossip-fallback.test.ts`）

### WX-GOSSIP-REQ-002 溯源标签（代际计算）

- 一手转述（听者从**亲历者**处直接听说）：`sourceCharacterId = viaCharacterId = 亲历者id`，`generation = 1`。
- 再传（听者从**转述者**处听说，转述者自己是 hearsay）：`sourceCharacterId` 沿用转述者那条 hearsay 的
  `sourceCharacterId`（或转述者自己是亲历者时为转述者 id）；`viaCharacterId = 转述者id`；
  `generation = 转述者那条记忆的 generation + 1`（若转述者是亲历者本人，等价于其 `generation` 视为 0）。
- LLM 在线路径产生的 `hearsayGenerated`（`applyFinalization` 既有分支）同样打标：
  `viaCharacterId = 对话对方 id`；`generation = 对方就同一 `tag` 已持有的最小 `generation` 值 + 1`
  （若对方是亲历者本人即无同 tag 的 hearsay，则 `generation = 1`）；`sourceCharacterId` 同上规则推导。
  找不到可关联的源（LLM 生成了本地没有溯源依据的内容）→ `sourceCharacterId = viaCharacterId = 对话对方id`、
  `generation = 1`（保守兜底，不抛）。

纯函数：`computeGeneration(existingViaMemory: MemoryEntry | undefined, viaId: string): { sourceCharacterId, viaCharacterId, generation }`
（`server/src/agent-brain/memory/gossip.ts`）：
- `existingViaMemory` 未定义或非 hearsay（即 via 是亲历者）→ `{ source: viaId, via: viaId, generation: 1 }`。
- `existingViaMemory` 是 hearsay 且有 `generation` → `{ source: existingViaMemory.sourceCharacterId ?? viaId, via: viaId, generation: existingViaMemory.generation + 1 }`。
- `existingViaMemory.generation` 缺失（旧数据无字段）→ 视为 `generation=1`（保守：至少算一次转述），结果 `generation=2`。

**验收 WX-GOSSIP-AC-002**：
- 源头亲历记忆（`type!=="hearsay"`）→ 由它派生的第一条 hearsay：`generation===1`，`source===via===亲历者id`。
- 对一条 `generation=1` 的 hearsay 再转述 → 新 hearsay `generation===2`，`source` 不变（仍是最初源头）、
  `via` 更新为这次的转述者。
- 旧数据（`generation` 字段 `undefined`）作为转述来源 → 新生成的 hearsay `generation===2`（保守计算，不抛、
  不产生 `NaN`/`undefined` 代际）。
- 测试 `test/gossip-provenance.test.ts` 全过。

映射测试：**WX-GOSSIP-TEST-002**（`test/gossip-provenance.test.ts`）

### WX-GOSSIP-REQ-003 "听说"保真前缀

纯函数 `formatHearsayContent(rawContent: string): string`（`gossip.ts`）：若 `rawContent` trim 后已以
"听说"或"据说"开头 → 原样返回；否则前缀"听说，"。用于：
1. 确定性兜底生成的 hearsay `content`（REQ-001）。
2. LLM 在线路径产出的 `hearsayGenerated`（`applyFinalization` 写入前统一过一遍 `formatHearsayContent`，
   即便 LLM 忘记加前缀也被兜底纠正——防幻觉当事实是**写入侧**强制，不依赖 prompt 是否被遵守）。
3. 对话台词里复述 hearsay 时（`hearsayA`/`hearsayB`/`speakerHearsay` 注入 prompt 前）同样过滤，
   `DialogueGenerator.buildDialogueContext` 组装 `hearsayA`/`hearsayB` 文本时对每条 hearsay 内容调用
   `formatHearsayContent`（若原文已含前缀不重复添加）。

**验收 WX-GOSSIP-AC-003**：
- `formatHearsayContent("老周昨晚喝多了")` → `"听说，老周昨晚喝多了"`。
- `formatHearsayContent("听说老周昨晚喝多了")` / `"据说老周..."` → 原样不变（幂等，不重复前缀）。
- `applyFinalization` 写入的 hearsay 记忆（无论来自 LLM `hearsayGenerated` 还是确定性兜底）`content`
  均以"听说"或"据说"开头。
- `buildDialogueContext` 组装的 `hearsayA`/`hearsayB` 文本中每一条 hearsay 记忆均带前缀。
- 测试 `test/gossip-prefix.test.ts` 全过。

映射测试：**WX-GOSSIP-TEST-003**（`test/gossip-prefix.test.ts`）

### WX-GOSSIP-REQ-004 防复读（近似重复检测）

纯函数 `server/src/agent-brain/memory/gossip.ts`（或同目录新文件 `repeat-guard.ts`——实现时二选一，
测试只依赖导出符号）：

- `normalizeForRepeatCheck(text: string): string`：trim + 折叠连续空白 + 去除中末尾标点 + 转小写。
- `isNearRepeat(candidate: string, recentBySpeaker: string[], threshold = 0.86): boolean`：
  对 `recentBySpeaker`（同一角色最近 **N=6** 句，调用方截取）中每一条与 `candidate` 做归一化后的
  **Dice 系数（bigram 集合相似度）**比较，任意一条 ≥ `threshold` → `true`。空输入/单字符串走精确匹配兜底。
- `shouldForceWindDown(speaker: string, candidateContent: string, transcript: { speaker: string; content: string }[], tags?: string[]): boolean`：
  白名单——`tags` 含 `"offline"` 或 `"deterministic"`（离线确定性占位台词，本就模板化、允许重复）→ 恒
  `false`，不误伤。否则取 `transcript` 中同 `speaker` 的最近 6 条 `content` 调用 `isNearRepeat`。

**接线**：`DialogueGenerator.generateNextTurn` 拿到 `llmOutput` 后，若
`shouldForceWindDown(normalizedSpeaker, llmOutput.content, session.transcript, llmOutput.tags)` 为
`true` → 覆盖 `shouldContinue=false`、`endReason` 设为"话题重复，自然收束"（内容本身仍返回，不丢弃这句，
只是强制转入收尾，不再产生下一 turn）。

**验收 WX-GOSSIP-AC-004**：
- `isNearRepeat`：候选与最近 6 句中某条高度相似（如仅标点/语气词差异）→ `true`；语义不同的正常对话轮次
  → `false`。
- 阈值边界：构造两条 bigram 相似度恰好在阈值上下的字符串，验证 `≥threshold` 与 `<threshold` 分支均可达
  （测试写死具体字符串对，量化断言）。
- `shouldForceWindDown`：`tags` 含 `"offline"` 时，即使内容与最近 6 句完全相同 → 仍返回 `false`（白名单
  不误伤离线占位台词）。
- `generateNextTurn` 集成：注入一个总是返回相同 `content` 的 stub LLM，连续调用触发复读检测后
  `shouldContinue===false` 且 `endReason` 含"重复"。
- 测试 `test/gossip-repeat-guard.test.ts` 全过。

映射测试：**WX-GOSSIP-TEST-004**（`test/gossip-repeat-guard.test.ts`）

### WX-GOSSIP-REQ-005 扩散度量端点

新文件 `server/src/api/routes/diffusion.ts`：

```
GET /api/diffusion/:tag
→ {
    tag: string,
    knownBy: Array<{ characterId: string; generation: number; via: string | null; atTick: number }>,
    curve: Array<{ day: number; knownCount: number }>
  }
```

- 只读，从记忆库推导（`memoryStore.getMemoriesByCharacter` 遍历全部角色，筛选
  `tags.includes(tag) || relatedObjects.includes(tag)` 的记忆——`tag` 匹配口径：记忆的 `tags` 数组含精确
  等于 `:tag` 的字符串）；每个角色只取该 `tag` 下**最早**一条记忆代表其"知晓时刻"。
- `knownBy[].generation`：该记忆的 `generation` 字段（`undefined` 时按**亲历者**处理，输出 `0`——没有
  `generation` 字段但持有非 hearsay 类型的记忆 = 亲历，`generation=0`；hearsay 但无 `generation` 字段的
  旧数据 → 输出 `1` 保守值，不输出 `undefined`/`null` 破坏 schema）。
- `knownBy[].via`：`viaCharacterId ?? null`。
- `curve`：按 `gameDay` 分桶的累计知晓人数（每天末尾快照，`day` 升序，`knownCount` 单调不减）。
- 未知 `tag`（无人持有）→ `knownBy: []`、`curve: []`，`200`（不是 404——"零扩散"是合法状态）。
- 路由文件本身不注册进 `server/src/index.ts`（该文件禁止改动，注册留待汇报后由允许改动的代理接线）；
  测试直接 `import diffusionRouter from "../server/src/api/routes/diffusion.js"` 挂到临时 `express()`
  实例上验证。

**验收 WX-GOSSIP-AC-005**：
- 3 个角色对同一 `tag` 分别持有：亲历记忆（无 `generation`）、`generation=1` hearsay、`generation=2`
  hearsay → `knownBy` 长度 3，`generation` 分别为 `0/1/2`，`via` 对应正确。
- 同一角色对同 `tag` 有多条记忆（如多次被转述）→ `knownBy` 中该角色只出现一次，取最早一条。
- `curve` 单调不减，末尾值等于 `knownBy.length`。
- 未持有该 `tag` 的世界 → `knownBy:[]`、`curve:[]`，HTTP `200`。
- 测试 `test/diffusion-endpoint.test.ts` 全过。

映射测试：**WX-GOSSIP-TEST-005**（`test/diffusion-endpoint.test.ts`）

### WX-GOSSIP-REQ-006 附身对话入记忆确认 + 端到端集成

确认（必要时补上）：`player-dialogue-runner.ts` 的 `endPlayerDialogue` 已经过
`dialogueGenerator.finalizeDialogueSession`（既有代码路径，零改动即满足——`server/src/api/player-dialogue-runner.ts`
不在本规格允许修改路径内，只读确认），因此玩家附身说的话与 NPC 自主对话共享同一条 finalize 记忆写入 +
八卦兜底路径，天然满足"同样写双方记忆+可被八卦兜底选中传播"。

**验收 WX-GOSSIP-AC-006**（集成测试，不新增生产代码，只验证既有拼接）：
- `WX_AGENT_BRAIN=1`：玩家附身 `npc_A`，通过 `startPlayerDialogue`/`sayInPlayerDialogue` 说出一条含唯一
  标记串的话 → `endPlayerDialogue` 触发 finalize → `npc_A` 记忆库出现该内容的 `conversation` 记忆。
- 安排 `npc_A` 与 `npc_B` 之后再对话并 finalize（确定性兜底路径，不联网）→ `npc_B` 记忆库出现一条
  `type=hearsay`、内容含该唯一标记串、`content` 带"听说/据说"前缀、`sourceCharacterId===npc_A`、
  `generation>=1` 的记忆。
- 全程 `fetchCalls===0`。
- 测试 `test/gossip-player-dialogue-integration.test.ts` 全过。

映射测试：**WX-GOSSIP-TEST-006**（`test/gossip-player-dialogue-integration.test.ts`）

---

## 3. 与 `WX_MEMORY_ISOLATION` 门控组合覆盖

四种组合各至少一条烟囱级断言（可分布在上述测试文件中，不必单独新文件）：

| `WX_MEMORY_ISOLATION` | `WX_AGENT_BRAIN` | 预期 |
|---|---|---|
| 关 | 关 | baseline 逐字节不变（现状） |
| 开 | 关 | turn 走按说话人分次 prompt；finalize 无兜底 hearsay（与现状一致） |
| 关 | 开 | turn 走原有共享 prompt；finalize 离线兜底产生带溯源 hearsay |
| 开 | 开 | turn 按说话人分次 + finalize 离线兜底产生带溯源 hearsay（两者互不干扰） |

## 4. 允许修改路径

- `server/src/agent-brain/memory/**`（新增 `gossip.ts` 等纯函数模块）
- `server/src/simulation/dialogue-generator.ts`（finalize 接线兜底、hearsay 前缀过滤、复读检测接线；
  不改变门控默认关时的既有签名/行为）
- `server/src/types/character.ts`（`MemoryEntry` 新增可选字段）
- `server/src/store/db.ts` / `server/src/store/memory-store.ts`（新增列 + 映射，向后兼容迁移）
- `server/src/api/routes/diffusion.ts`（新建，不注册进 index.ts）
- `test/**`（新增测试）
- `spec/021-living-town-gossip.md`（本文件）

## 5. 禁止修改路径

- `server/src/index.ts`（注册行留待汇报，由允许改动的代理接线）
- `server/src/**/relationship*` / `**/store/relationship-store*`（并行代理在建）
- `server/src/agent-brain/planning/**`
- `server/src/simulation/simulation-engine.ts`
- `server/src/llm/llm-client.ts` / `server/src/llm/brain-router.ts` / `server/src/llm/brain-routing.ts`（provider/router 内部）
- `harness/requirement-traceability.json`（待加条目写进汇报，不直接改）
