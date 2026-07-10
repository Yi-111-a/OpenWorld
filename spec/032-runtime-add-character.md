# spec/032 — 运行时新增角色(玩家写一小段设定 → 融入现有世界观/地图/势力)

- 状态：approved（第一阶段实现——核心域能力；出图/客户端 UI 排在后续阶段）
- 关联：`orchestrator/src/world-design-utils.mjs`（`normalizeWorldDesign` 的势力/描述规整模式，
  本 spec 的人设扩写复用同一批确定性兜底思路，不重新发明）、`generators/character/src/
  generate-world-npc.mjs`（已验证的真实精灵图生成 CLI，第二阶段接入）、`server/src/core/
  character-manager.ts`（角色内存态管理，本 spec 新增运行时添加能力）、`server/src/api/routes/
  god.ts`（现有"上帝之手"面板，本 spec 的客户端入口复用同一面板加新 tab，不新建面板）。
- 背景（不要重新排查）：现在的角色全部是服务器启动那一刻从 `config/characters/*.json` 一次性
  读进 `CharacterManager` 内存 Map（`initialize()`），运行中途没有"新增一个角色"的口子。
  `config/world.json` 的 `metadata` 字段（`worldName`/`worldDescription`/`worldSocialContext`/
  `factions:[{id,name,stance,description}]`/`worldBlurb`）已经是既有的、稳定的世界观数据源
  （见 `orchestrator/src/config-generator.mjs` 写入位置），本 spec 直接读取它，不新增世界观
  存储结构。并非所有世界都有 `factions`/`worldBlurb`（旧世界/手写 fixture 缺省），必须优雅降级。
- 红线沿用：
  - `WX-SEC-REQ-001` —— LLM 只产人设文案（性格/外貌/动机/说话风格/初始记忆/为什么加入某势力
    的一句话），势力**只能从 `metadata.factions` 里选一个已存在的 id**，不允许 LLM 发明新势力；
    从"用户一句话+LLM输出"落成真正的角色内存态/磁盘文件全部是确定性代码。
  - 离线可验证：`ORCHESTRATOR_API_KEY` 缺失或 `WX_OFFLINE=1` 时走确定性兜底（关键词匹配已有
    trait + 哈希选一个已有 faction + 拼接固定模板人设），同输入两次调用逐字段一致。
  - 不破坏既有能力：新增角色不改变任何既有角色的内存态/磁盘文件；服务器重启后新角色必须还在
    （落盘，不是纯内存临时对象）。
  - 不产生孤立数据：新角色必须与**每一个既有角色**建立初始关系行（陌生人，0/0），避免关系图/
    冷却计算遇到"某一方没有关系记录"的未定义行为。

## 1. 人设扩写服务（WX-ADDCHAR-REQ-001）

### WX-ADDCHAR-REQ-001 一句话 + 世界观上下文 → 完整 CharacterProfile 草案
**状态：** approved
**描述：**
- 新文件 `server/src/services/character-expand.mjs`（或 `.ts`，视调用方是否需要类型——建议
  `.ts`，与 server 其余代码一致，用 `chatJSON`-等价的 server 侧 LLM 客户端，若 server 侧尚无
  通用 LLM 客户端封装，镜像 `orchestrator/src/models/llm-client.mjs` 的离线兜底/结构化输出
  模式各写一份小的，不跨包引入 orchestrator 依赖）。
- 导出 `expandCharacterBlurb({ blurb, worldMetadata, existingFactionIds }): Promise<CharacterDraft>`：
  - 有 key 时：把 `blurb`（用户一句话）+ `worldMetadata.worldDescription/worldSocialContext/
    factions/worldBlurb`（缺失字段整体省略，不拼"undefined"）拼进 prompt，要求 LLM 输出
    `{role, personality, appearance, motivation, socialStyle, initialMemories, factionId,
    factionReason}`；`factionId` 必须是 `existingFactionIds` 集合里的一个，否则整体判定非法
    （镜像 `normalizeWorldDesign` 对 giverId/targetId 的"必须是真实 id，否则整体回退"纪律）。
    `existingFactionIds` 为空（世界没有势力数据）时，prompt 不提势力这一段，输出也不含
    `factionId`/`factionReason`。
  - 无 key / `WX_OFFLINE=1` 时：`traitsFor()`-同款关键词匹配（复用既有 `server/src/core/
    trait-library.ts` 的匹配表——找不到已注册的关键词就换一套等价的确定性文本模板，不是
    生搬 trait 库，只是复用"关键词匹配"这个思路）从 `blurb` 里抽人设关键词，`existingFactionIds`
    非空时用 `fnv1aHex(blurb)` 确定性选一个，拼固定模板句。
  - 校验：`factionId`（若有）不在 `existingFactionIds` 里 → 整体丢弃该字段（角色仍然创建，只是
    不挂势力），不因势力字段非法而拒绝整个请求。
**验收：**
- WX-ADDCHAR-AC-001a：给定含 2 个 faction 的 `worldMetadata` + 离线模式，两次调用同一 `blurb`
  结果逐字段一致，`factionId` 属于给定集合。
- WX-ADDCHAR-AC-001b：`existingFactionIds` 为空数组 → 输出不含 `factionId`/`factionReason`，
  不抛错。
- WX-ADDCHAR-AC-001c：（在线路径，若有测试 key 才跑，否则跳过并在证据里注明）LLM 返回一个
  不存在的 `factionId` → 规整后该字段被丢弃，其余字段原样保留。
**测试映射：** `test/character-expand.test.ts`（离线路径为主，纯函数/确定性断言）。

## 2. CharacterManager 运行时新增角色(WX-ADDCHAR-REQ-002)

### WX-ADDCHAR-REQ-002 CharacterManager.addProfile() + 落盘 + 关系播种
**状态：** approved
**描述：**
- `server/src/core/character-manager.ts` 新增方法 `addProfile(profile: CharacterProfile,
  opts: { mapId?: string | null }): void`：
  - 复用既有 `buildInitialCharacterState(profile, this.worldManager, occupiedPointIds, seedSalt)`
    （同一文件内已有的既有函数，`initialize()` 已在用）算出生位置——`occupiedPointIds` 从
    `this.getAllProfiles()` 当前已占用点重新收集一次，不与既有角色抢锚点；没有可用锚点/
    `homePointId` 时走既有的"随机可走格兜底"分支（既有函数本就有这条路径，不新增）。
  - `this.profiles.set(profile.id, profile)` + `charStateStore.initCharacterState(state)`
    （与 `initialize()` 处理单个角色的逻辑完全一致，抽出来复用而不是复制粘贴——若
    `initialize()` 当前是内联循环，先做一个不改变行为的小重构：抽出
    `initializeOneCharacter(profile, occupiedPointIds, seedSalt)` 私有方法，`initialize()`
    循环调用它，`addProfile()` 也调用它）。
  - 初始记忆按 `profile.initialMemories` 写入（镜像 `initialize()` 已有的去重写入逻辑）。
- 落盘：新增 `server/src/utils/config-loader.ts` 导出 `writeCharacterProfile(worldDir, profile)`
  ——写 `config/characters/<id>.json` + 原子更新 `characters-index.json`（读出、push、写回，
  与 `characters-index.json` 现有 `[{id,name,mapId}]` 形状一致）。
- 关系播种：新增 `server/src/store/relationship-store.ts` 导出 `seedNeutralRelationships
  (newId: string, existingIds: string[]): void`——对每个 `existingIds` 里的角色，双向各插入
  一条 `{affinity:0, familiarity:0, label:"陌生人", labelIsFixed:false}`（若该方向已存在则跳过，
  幂等）。
- 新事件类型 `"character_added"`（追加到 `SimEventType`），`addProfile` 的调用方（API 路由，
  见 §3）负责在角色成功创建后 `eventStore.appendEvent(...)`，`data` 含 `characterId`/`name`/
  `factionId`（若有）——`addProfile` 本身不发事件（保持它是一个纯粹的"内存+落盘"操作，
  事件发不发、发什么由调用方决定，镜像既有 `mental-break.ts` 与 `simulation-engine.ts` 的分工）。
**验收：**
- WX-ADDCHAR-AC-002a：调用 `addProfile` 后，`getAllProfiles()` 包含新角色，`getState(newId)`
  返回合法坐标（在地图边界内、落在可走格上，不与既有角色出生点完全重合）。
- WX-ADDCHAR-AC-002b：`config/characters/<id>.json` 与 `characters-index.json` 均已正确写入
  磁盘（真实文件系统断言，非 mock）；重新 `loadCharacterProfiles()` 能读到新角色。
- WX-ADDCHAR-AC-002c：新角色与调用前**所有**既有角色之间都出现双向"陌生人"关系行
  （`getAllRelationships()` 断言覆盖，含角色数量>2 的情形）。
- WX-ADDCHAR-AC-002d：既有角色的 profile/state/relationship 数据在整个过程中逐字节不变
  （回归断言）。
**测试映射：** `test/character-manager-add.test.ts`。

## 3. API 路由(WX-ADDCHAR-REQ-003)

### WX-ADDCHAR-REQ-003 POST /api/characters
**状态：** approved
**描述：**
- 新路由 `server/src/api/routes/characters.ts`（既有文件，追加一个 handler）：
  `POST /api/characters { blurb: string, mapId?: string }` →
  1. 读 `appContext` 当前 `worldMetadata`（`loadWorldConfig().metadata`，缺省 `{}`）+
     `characterManager.getAllProfiles().map(p=>p.faction).filter(Boolean)` 去重得
     `existingFactionIds`（若 `metadata.factions` 存在则用它的 id 集合，否则空集合）。
  2. 调 `expandCharacterBlurb(...)`（§1）得到草案。
  3. 确定性拼出 `id`（`npc_<下一个序号>`，从 `characters-index.json` 现有最大序号+1 推，
     防止与既有 id 冲突）+ trait 分配（复用既有 `traitsFor`）。
  4. `characterManager.addProfile(profile, {mapId})` + `writeCharacterProfile(...)` +
     `seedNeutralRelationships(...)`（§2）。
  5. `eventStore.appendEvent({type:"character_added", ...})`。
  6. 返回 `201 { id, name, role, factionId }`（不含精灵图路径——本阶段精灵图是**后续阶段**，
     客户端此刻用既有的"无精灵图占位"回退渲染，不阻塞本阶段验收）。
- 失败路径：`blurb` 为空 → 400；扩写/落盘任一步失败 → 500，且已执行的步骤需可回滚或至少不
  产生半成品(若 `addProfile` 已成功但落盘失败，记录日志、不隐藏错误，把这条已知限制写进
  证据 notes，不在本阶段做完整事务回滚——过度设计，等真正需要再补)。
**验收：**
- WX-ADDCHAR-AC-003a：真实 HTTP 请求（`supertest`风格或既有测试里的自建 fetch 客户端，
  参照本仓库其余路由测试的既有方式）离线模式下 201，返回体含新角色 id；
  `GET /api/characters` 能看到新角色；`GET /api/relationships` 能看到新角色与既有角色的
  关系行。
- WX-ADDCHAR-AC-003b：`blurb` 缺失/空字符串 → 400，不创建任何角色（无副作用）。
**测试映射：** `test/character-add-api.test.ts`。
**证据要求：** 三节测试全绿日志 + 一次真实（或离线）`POST /api/characters` 请求-响应实录 +
`npm run verify` 回归全绿。

## 4. 精灵图生成（异步）（WX-ADDCHAR-REQ-004）

### WX-ADDCHAR-REQ-004 角色创建后异步生成精灵图 + 状态查询
**状态：** approved
**背景（不要重新排查）：** `generators/worldgen/create-grid-world.mjs` 已有对
`generators/character/src/generate-world-npc.mjs` 的子进程调用范式——
`buildSpriteArgsForCharacter(profile, {worldDir, worldVisualContext, provider})`（纯函数，拼
CLI 参数）+ `generateAllCharacterSprites({worldDir, provider, nodeBin})`（对 `characters-index.json`
里每个角色 `spawnSync` 调用该脚本，单个失败只警告、不中断）。真实图像生成走 `APIMART_API_KEY`
（`--provider apimart`，默认）或 `IMAGE_GEN_API_KEY`（`--provider ark`）；两者皆缺时脚本本身
`throw`（无离线分支——这是刻意的，图像生成没有"确定性兜底图"这回事）。
**描述：**
- `server/src/services/character-sprite-job.ts`（新文件）：
  - `interface SpriteJobStatus { status: "none" | "generating" | "done" | "failed"; error?: string }`。
  - 内存态 `Map<characterId, SpriteJobStatus>`（**瞬态、不落盘**——服务器重启后所有 in-flight
    job 状态归零，重启后未完成的 job 需要重新触发，本阶段不做"重启恢复未完成 job"，仅落盘的
    `spritesheet.png` 文件本身是唯一权威真相：文件存在即 done，不存在即需要重新触发）。
  - `hasSpriteImageKey(): boolean` —— 检查 `APIMART_API_KEY` 或 `IMAGE_GEN_API_KEY` 是否存在
    （纯函数读 `process.env`，无副作用，供路由判断"是否值得 spawn"）。
  - `triggerSpriteGeneration(params: { worldDir: string; profile: CharacterProfile;
    worldVisualContext?: string; provider?: "apimart" | "ark"; spawnFn?: typeof spawn }): void`：
    - 若 `hasSpriteImageKey()` 为 false → 直接把该角色状态置为 `"failed"`（`error: "缺少图像
      API key"`），**不** spawn 子进程，同步返回（调用方据此在响应里标 `spriteJob: "skipped"`）。
    - 否则：状态置 `"generating"`，用既有 `buildSpriteArgsForCharacter` 拼参数，
      `spawnFn ?? spawn`（child_process，非 `spawnSync`——不阻塞事件循环/HTTP 响应）异步调用
      `generate-world-npc.mjs`；进程 `exit` code 0 → 状态置 `"done"`，非 0 → 状态置 `"failed"`
      并记录 stderr 摘要到 `error`。`spawnFn` 参数是测试注入点（镜像 sharp 依赖注入模式），
      测试永不启动真实子进程/真实网络请求。
- `server/src/api/routes/characters.ts`：
  - `POST /` 成功路径（`addProfile` + 落盘 + 关系播种 + 事件之后）新增一步：调用
    `triggerSpriteGeneration(...)`（`worldVisualContext` 取自 `worldMetadata.worldDescription`），
    响应体新增字段 `spriteJob: "triggered" | "skipped"`。
  - 新增 `GET /:id/sprite-status` → 
    1. 若 `characters/<id>/spritesheet.png` 已存在于磁盘（真实文件系统检查）→
       `{status:"done"}`（覆盖"服务器重启后 in-flight 记录归零，但生成其实早已完成"的情形——
       磁盘文件是唯一权威真相，内存 job 表只是"进行中"这一瞬态的辅助信息）。
    2. 否则查内存 job 表，查无该 id → `{status:"none"}`。
    3. 目标角色不存在 → 404。
**验收：**
- WX-ADDCHAR-AC-004a：注入假 `spawnFn`（立即 emit `exit` code 0，不发真实请求）→
  `triggerSpriteGeneration` 后短暂等待，`GET /:id/sprite-status` 从 `generating` 变为 `done`。
- WX-ADDCHAR-AC-004b：注入假 `spawnFn` emit `exit` code 1 → 状态变为 `failed`，`error` 非空。
- WX-ADDCHAR-AC-004c：`hasSpriteImageKey()` 为 false（测试里清空相关 env）→
  `triggerSpriteGeneration` 从不调用 `spawnFn`，状态直接为 `failed`；`POST /api/characters`
  响应体 `spriteJob: "skipped"`。
- WX-ADDCHAR-AC-004d：`characters/<id>/spritesheet.png` 已存在于磁盘、内存表无记录（模拟服务器
  重启后查询一个早先构建时就有精灵图的既有角色）→ `GET /:id/sprite-status` 返回 `done`，不因
  内存表查无记录而误判 `none`。
- WX-ADDCHAR-AC-004e：目标角色 id 不存在 → `GET /:id/sprite-status` 返回 404。
**测试映射：** `test/character-sprite-job.test.ts`。
**红线：** 真实图像 API 调用/真实子进程从不在 CI 中执行；测试只用注入的假 `spawnFn`；
子进程调用失败不影响已经落盘成功的角色数据（角色创建成功与精灵图生成成功是两件独立的事）。

## 5. 客户端 UI（WX-ADDCHAR-REQ-005）

### WX-ADDCHAR-REQ-005 "上帝之手"面板新增"添加角色"tab
**状态：** approved
**描述：**
- `client/src/ui/services/api-client.ts` 新增 `addCharacter({blurb, mapId?}): Promise<{id,name,
  role,factionId,spriteJob}>`（`POST /api/characters`）与
  `getSpriteStatus(id): Promise<{status,error?}>`（`GET /api/characters/:id/sprite-status`）。
- `client/src/ui/panels/GodPanel.tsx`：`TabKey` 加 `"addCharacter"`；新 tab 内容：
  - 一个多行文本框（一句话人设 blurb）+ 提交按钮（镜像既有 whisper tab 的
    `busy`/`showFlash`/清空输入模式，不新造一套状态管理范式）。
  - 提交成功后：`showFlash("ok", ...)` 显示新角色名 + id；若 `spriteJob==="triggered"`，
    每 3 秒轮询一次 `getSpriteStatus(id)` 直到 `done`/`failed`（上限 10 次，超时即停止轮询、
    不报错——精灵图生成本就是"最终一致"，客户端不需要无限等）；轮询期间在 flash 区域下方
    显示"精灵图生成中…"提示，`done` 后提示"精灵图已生成"，`failed` 后提示"精灵图生成失败
    （角色本身已创建，暂用占位渲染）"。
  - 若 `spriteJob==="skipped"`（无图像 key）→ 直接提示"角色已创建（未配置图像生成，使用占位
    渲染）"，不发起轮询。
- i18n：`zh.json`/`en.json` 新增 `god.tabAddCharacter`/`god.addCharacterBlurbLabel`/
  `god.addCharacterPlaceholder`/`god.addCharacterSubmit`/`god.addCharacterSuccess`/
  `god.spriteGenerating`/`god.spriteDone`/`god.spriteFailed`/`god.spriteSkipped`。
**验收：**
- WX-ADDCHAR-AC-005a：组件测试——填写 blurb、点提交 → 调用 `apiClient.addCharacter` 且
  传入正确 body；成功后输入框清空、显示成功 flash。
- WX-ADDCHAR-AC-005b：`spriteJob==="triggered"` 时，mock `getSpriteStatus` 首次返回
  `generating`、第二次返回 `done` → 组件轮询并最终显示"精灵图已生成"（用假定时器 `vi.useFakeTimers`
  推进，不真实等待 3 秒 ×N）。
- WX-ADDCHAR-AC-005c：`spriteJob==="skipped"` 时不调用 `getSpriteStatus`。
**测试映射：** `client/src/ui/panels/__tests__/GodPanel-addCharacter.test.tsx`。

## 变更记录
- 2026-07-06：新增 spec/032。用户要求"运行时新增角色，结合世界观/地图/势力"，锁定第一阶段
  范围为核心域能力（人设扩写 + CharacterManager 运行时新增 + 落盘 + 关系播种 + API 路由），
  精灵图生成与客户端 UI 明确排到后续阶段，避免第一轮任务范围过大。
- 2026-07-08：补全 §4/§5（WX-ADDCHAR-REQ-004 精灵图异步生成、WX-ADDCHAR-REQ-005 客户端 UI）
  完整规格（描述+验收标准+测试映射），此前仅记录范围未定细节。子代理据此并行实现两节
  （后端/前端文件互不重叠，按本节契约各自实现，联调由主代理收口）。
