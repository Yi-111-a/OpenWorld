# spec/030 — 一键生成完整像素多图世界（一句话 + 网格尺寸 → 可玩 bundle + 真实角色精灵）

- 状态：approved（规划）→ 实现中
- 关联：`generators/worldgen/`（新链路 C：`design.mjs`/`art.mjs`/`collision.mjs`/`build-world.mjs`/
  `run.mjs`，已验证的一句话→N×M 可玩世界四步管线，`daguanyuan-chainC-real`~`v9`
  多次真实运行迭代）、`generators/worldgen/structure-pipeline.mjs`（另一条"结构先行"增量式管线，
  产出了 `output/worlds/cyberpunk-play`，逐格 `expand`/`auto` 调用、当前仅注册 `market`/`shipyard`
  两个主题）、`generators/character/src/generate-world-npc.mjs`（已验证可用的真实 apimart
  gpt-image-2 图生图角色精灵生成器，本次会话中手动用其修复过另一个世界的角色精灵）。
- 前置：Phase 0–4（自由移动/多地图/经济/数值需求）已在工作树，`npm run verify` 离线全绿；
  链路 C 四步脚本（`design.mjs`~`build-world.mjs`）已存在且已被真实运行验证过（`WORLDGEN_FAKE=1`
  与真实 key 两种路径均已用于 `output/worldgen-runs/daguanyuan-chainC-*`）。
- 范围：仅新增 `generators/worldgen/create-grid-world.mjs`（编排层，纯粹是链路 C 四步 +
  角色精灵生成的薄封装）与对应测试 `test/create-grid-world.test.ts`。**不改**
  `generators/worldgen/design.mjs`/`art.mjs`/`collision.mjs`/`build-world.mjs`/`run.mjs`
  的既有行为（本 spec 只调用它们的既有导出函数，零改动其内部逻辑）；**不改**
  `generators/worldgen/structure-pipeline.mjs`（该文件保持独立、继续服务于"结构先行"这条不同的
  产出路径，不在本 spec 的编排范围内——见"设计决策"一节）；**不改** `generators/character/src/
  generate-world-npc.mjs`（原样复用其现有 CLI 契约）；**不改** `server/`、`client/`、
  `orchestrator/`（`npm run create` 主管线）——本 spec 完全独立于那条单图管线。
- 红线沿用：
  - `WX-SEC-REQ-001` —— LLM 只产创意层内容（world-design.json 的地点/角色文案、每格出图 prompt
    的场景身份描述），落成 `output/worlds/<worldId>/` bundle 的全部是既有确定性代码
    （`build-world.mjs` 等），本 spec 新增编排层不引入任何新的"LLM 直接改权威状态"路径。
  - 离线可验证：`--fake` 时全链路（含新增编排层）不发任何网络请求；角色精灵生成没有离线分支
    （`generate-world-npc.mjs` 本身要求真实图像 API key），`--fake` 模式下编排层必须自动跳过该步骤，
    不得因缺 key 报错阻断整条命令。
  - 不破坏 Phase 0–4 与既有 worldgen 链路 C 任何测试/证据/产物（`output/worlds/daguanyuan-play`、
    `output/worlds/cyberpunk-play` 等既有世界目录不受影响）。
  - 真实图像/角色精灵生成 env 门控（`APIMART_API_KEY`）、可降级（单个角色精灵生成失败只警告、
    不中断其余角色与整体命令）、不泄漏 key（key 全程走 env，不写入日志/产物）、不进 CI。

## 0. 背景与设计决策（不要重新排查）

`generators/worldgen/` 目录下实际存在**两条独立的、都已被真实验证过的"一句话→多格世界"管线**：

1. **链路 C**（`design.mjs`→`art.mjs`→`collision.mjs`→`build-world.mjs`，`run.mjs` 编排）：
   一次 LLM 调用产出全部 N×M 格的结构化设计（`world-design.json`+`layout.json`），出图用
   "整幅世界草图切片"（`WORLDGEN_MODE=slice`，默认模式）一次调用出全局草图再按重叠几何切成
   N×M 张成品图（零接缝、画风统一），碰撞层对每格独立做连通修复。**已被真实运行验证**
   （`output/worldgen-runs/daguanyuan-chainC-real`~`v9` 系列，多轮迭代出图 prompt 与超分/连通逻辑）。
   `design.mjs` 内部已把 `globalStyle.artStyle` 硬编码为 `FIXED_ART_STYLE = "高精细像素艺术 /
   pixel art"`（不接受 LLM 覆盖），因此链路 C 本就有像素风保证；本 spec 在编排层再加一道独立于
   `design.mjs` 内部实现的确定性关键词检测/注入，双保险不依赖对 `design.mjs` 实现细节的信任。
   **未生成真实角色精灵**——`build-world.mjs` 只把角色 JSON 档案（含 `appearanceHint` 文本）落到
   `config/characters/*.json`，不调用任何图像生成，客户端 `BootScene.ts` 加载
   `/assets/characters/<id>/spritesheet.png` 时该文件不存在（已核实：`output/worlds/
   daguanyuan-chainC-fake` 等链路 C 产物目录下没有 `characters/` 子目录）。**这是本 spec 要补的
   唯一真实缺口。**
2. **结构先行管线**（`structure-pipeline.mjs`）：`expand`/`auto` 一次只扩一格，靠西/北已存在的
   邻居做贴边式图生图续接，主题函数当前只注册了 `market`/`shipyard` 两种（文件顶部注释自述
   "注册制，后续随管线扩充"），产出了 `output/worlds/cyberpunk-play`（4 格，2×2，两种主题各出现
   两次）。这条管线的价值在"任意继续扩图、贴边连续性极致"，但**尚不是一个能一条命令产出任意
   N×M 网格的工具**——网格越大，能选的主题种类不会随之增加（只有 2 个注册主题，超过 4~6 格后
   必然出现主题重复），且每格都要一次独立的 LLM 决策 + 一次图生图 API 调用（N×M 格 = N×M 次
   API 调用，链路 C 的 slice 模式只需 1 次草图调用）。

**决策：本 spec 把 `create-grid-world.mjs` 编排在链路 C 之上，而不是循环调用
`structure-pipeline.mjs` 的 `auto`/`portals`。** 理由：(a) 链路 C 已经是一条完整、已验证、
一次命令产出任意 N×M 网格的管线，完全满足"一句话 + 网格尺寸 → 完整可玩世界"的任务目标；
(b) 结构先行管线当前的主题注册表（2 种）不足以支撑"任意网格尺寸不重复"的诉求，若要用它作为
本 spec 的底座，必须先扩充主题注册表——这是结构先行管线自身范围内的工作，不属于"一键网格世界"
编排层的范围，会违反"不顺手重构无关模块"的任务约束；(c) 链路 C 每格出图共享同一张草图，
API 成本随格数几乎不变（1 次草图调用 + 可选超分），结构先行管线成本随格数线性增长
（N×M 次独立调用）。`structure-pipeline.mjs` 保持不变、继续独立存在，供后续如确有需要扩充
其主题注册表后再考虑接入。

## 1. 像素风硬默认（WX-GEN-REQ-017）

### WX-GEN-REQ-017 一句话入口的像素风格硬默认
**状态：** approved
**描述：**
- `generators/worldgen/create-grid-world.mjs` 新增纯函数 `detectStyleKeywords(prompt)`：
  对一句话文本做确定性、大小写不敏感的关键词匹配，返回
  `{ hasPixelKeyword, hasOtherStyleKeyword, matched }`。关键词表覆盖"像素/pixel"与至少 5 种
  其它常见画风关键词（写实/水彩/油画/动漫/低多边形等，中英双语）。
- 新增纯函数 `enforcePixelStyleDefault(prompt)`：
  - 若 `hasPixelKeyword` 为真 → 原样返回 `prompt`，`injected:false`。
  - 若 `hasOtherStyleKeyword` 为真（用户已明确选择别的画风）→ 原样返回 `prompt`，
    `injected:false`（尊重用户显式选择，不覆盖）。
  - 否则 → 返回 `prompt` 后追加确定性像素风后缀的新字符串，`injected:true`。
  同输入两次调用逐字段一致（无随机/挂钟参与）。
- CLI 主流程调用 `enforcePixelStyleDefault` 处理用户输入后，才把结果传给
  `design.mjs` 的 `runDesign({ userPrompt, ... })`——即使 `design.mjs` 内部本就有
  `FIXED_ART_STYLE` 硬编码兜底，编排层的检测/注入独立生效、不依赖对下游实现细节的信任。
**验收：**
- WX-GEN-AC-017a：`detectStyleKeywords("一个像素风小镇")`/`("a pixel art village")` 均判定
  `hasPixelKeyword:true`。
- WX-GEN-AC-017b：`detectStyleKeywords("一个写实风格的中世纪城堡")` 判定
  `hasOtherStyleKeyword:true`、`hasPixelKeyword:false`。
- WX-GEN-AC-017c：`enforcePixelStyleDefault("江南水乡古镇")`（无画风关键词）返回
  `injected:true`，且返回的 `prompt` 同时包含原文与 "pixel"（大小写不敏感包含判定）。
- WX-GEN-AC-017d：`enforcePixelStyleDefault` 同输入两次调用 `toEqual`（确定性）。
**测试映射：** WX-GEN-TEST-017（`test/create-grid-world.test.ts`，纯函数级，进 CI）。
**证据要求：** 单元测试通过日志（`npx vitest run test/create-grid-world.test.ts`）。

## 2. 一键网格世界编排（WX-GEN-REQ-018）

### WX-GEN-REQ-018 一句话 + 网格尺寸一条命令产出完整可玩 bundle
**状态：** approved
**描述：**
- `generators/worldgen/create-grid-world.mjs` 提供 CLI：
  ```
  node generators/worldgen/create-grid-world.mjs "一句话描述" [cols=2] [rows=2] \
    [--world-id=xxx] [--density=1.5] [--fake] [--skip-sprites] [--sprite-provider=apimart|ark]
  ```
  `cols`/`rows` 缺省时默认 2×2（量化默认值，非"合理默认"这类不可验证表达）。
- 主流程依次调用既有链路 C 四步导出函数（零改动其实现）：
  `design.mjs#runDesign` → `art.mjs#runArt` → `collision.mjs#runCollision` →
  `build-world.mjs#runBuild`，产出 `output/worlds/<worldId>/`（bundle 目录结构与
  `output/worlds/daguanyuan-play` 一致：`config/world.json`+`config/scene.json`+
  `config/characters/*.json`+`config/characters/characters-index.json`+
  每格 `map/cell_R_C/{05-walkable-grid.json,06-background.png,06-final.tmj}`）。
- `--fake` 透传为 `process.env.WORLDGEN_FAKE="1"`，四步全部走各自既有的离线确定性分支，
  不发任何网络请求、不需要任何 key。
- `--world-id`/`--density` 语义与 `run.mjs` 一致（`density` 影响角色数量公式，见
  `design.mjs#computeCounts`）。
**验收：**
- WX-GEN-AC-018a：`--fake` 模式下跑通 2×2/3×3 两种网格尺寸，均以 exit code 0 结束，
  产出目录含 `gridCols×gridRows` 个 `map/cell_R_C/` 子目录、`config/world.json` 的
  `metadata.gridCols`/`gridRows` 与入参一致。
- WX-GEN-AC-018b：产出的 `output/worlds/<worldId>/` 目录可被现有服务端
  `WORLD_DIR=<该目录> npx tsx server/src/index.ts` 直接加载启动，`GET /api/world/time`
  与 `GET /api/characters` 均返回 200 且角色数量与 `characters-index.json` 长度一致
  （零服务端改动验证）。
- WX-GEN-AC-018c：不传 `cols`/`rows` 时默认按 2×2 生成（量化默认值断言）。
**测试映射：** WX-GEN-TEST-018——CLI 主流程本身依赖真实文件系统/子步骤耗时操作，不适合作为
`vitest` 单测断言逐行为；离线可验证部分见 §1/§3 的纯函数单测。CLI 端到端行为通过 §4"证据要求"
的真实（`--fake`）命令行运行 + 手工/脚本核验产物目录结构与服务端联调确认，日志作为证据，
不进自动化测试套件（与本项目现有 `run.mjs`/`structure-pipeline.mjs` 等 CLI 编排脚本的验证方式
一致——这些脚本本身也没有专门的 `.test.ts`，验证方式是运行日志 + 产物核验）。
**证据要求：** 见 §4 统一证据要求。

## 3. 角色真实精灵生成收口（WX-GEN-REQ-019）

### WX-GEN-REQ-019 网格世界的每个角色补齐真实精灵图
**状态：** approved
**描述：**
- 新增纯函数 `buildSpriteArgsForCharacter(profile, { worldDir, worldVisualContext, provider })`：
  从单个角色 profile 对象（`build-world.mjs` 产出的 `config/characters/<id>.json` 内容）
  拼出 `generate-world-npc.mjs` 需要的参数对象 `{ id, name, role, desc, worldVisualContext,
  worldDir, provider }`。`desc` 取 `appearanceHint`（非空时）否则回退
  `` `${role}，${personality}` ``。`id` 缺失时抛错（不产出半成品调用）。纯函数、无 IO。
- 新增纯函数 `deriveWorldVisualContext(worldDesign)`：从 `world-design.json` 的
  `globalStyle.{era,palette,mood}` 拼接一句视觉基调描述，全部缺失时回退
  `worldDescription`，再缺失回退空字符串。
- 新增 `generateAllCharacterSprites({ worldDir, provider })`：读
  `<worldDir>/config/characters/characters-index.json`，对每个角色读取其 profile JSON、
  用上述纯函数拼参数、`spawnSync` 调用 `generators/character/src/generate-world-npc.mjs`
  （`stdio:"inherit"`，让真实出图进度对用户可见）。单个角色调用失败
  （exit code 非 0）只记录进 `failed` 数组并打印警告，不中断循环、不影响其余角色与主流程退出码。
  返回 `{ total, ok, failed:[{id, error}] }`。
- CLI 主流程在 `runBuild` 完成后调用 `generateAllCharacterSprites`，除非
  `--fake`（无离线分支，强制跳过）或显式 `--skip-sprites`。
- 生成结果落在 `<worldDir>/characters/<id>/spritesheet.png`（`generate-world-npc.mjs` 既有
  的既定输出路径，未做任何改动），与客户端 `BootScene.ts` 期望的
  `/assets/characters/<id>/spritesheet.png` 路径吻合（服务端静态资源挂载零改动）。
**验收：**
- WX-GEN-AC-019a：`buildSpriteArgsForCharacter` 对含 `appearanceHint` 的 profile 优先使用
  该字段作 `desc`；对不含该字段的 profile 回退 `role`+`personality` 拼接；对缺 `id` 的
  profile 抛错。
- WX-GEN-AC-019b：`deriveWorldVisualContext` 对含完整 `globalStyle` 的 world-design 正确拼接
  三段；对空对象返回空字符串（不抛错）。
- WX-GEN-AC-019c（真实运行验证，不进 CI）：对一个真实（非 fake）生成的小网格世界
  （例如 2×2、6 个角色）运行 `generateAllCharacterSprites`，至少 1 个角色成功产出
  `characters/<id>/spritesheet.png` 且为合法 PNG（可被 sharp 读出 metadata），确认
  `generate-world-npc.mjs` 的既有契约在本编排层下继续可用、参数拼装正确。
- WX-GEN-AC-019d：人为让某一个角色的精灵生成失败（如临时改错其 provider）不影响
  `generateAllCharacterSprites` 处理完其余角色、也不影响整条 CLI 命令以非 0 退出码强行中断
  ——`failed` 数组记录该角色、其余角色正常完成。
**测试映射：** WX-GEN-TEST-019（`test/create-grid-world.test.ts` 覆盖 AC-019a/b 纯函数部分，
进 CI；AC-019c/d 为真实图像 API 调用，env 门控、不进 CI，见 §4）。
**证据要求：** 见 §4 统一证据要求。

## 5. 叙事层接入（WX-GEN-REQ-020）

### WX-GEN-REQ-020 网格世界一键管线接入势力/世界简介/主线任务大纲/个人目标
**状态：** approved
**描述：**
- 新增 `generators/worldgen/narrative.mjs`，导出 `applyNarrativeLayer({ runDir, worldDir })`。
  **不改** `generators/worldgen/design.mjs`/`build-world.mjs` 的任何既有行为（沿用本 spec §0
  的"不改"清单）——全部工作在 `runBuild()` 完成之后作为一个纯粹的后处理步骤，只读写
  `output/worlds/<worldId>/` bundle 里的静态 JSON 文件。
- `create-grid-world.mjs` 主流程在 `runBuild()` 完成后、`generateAllCharacterSprites()`
  （或 `--skip-sprites`）之前调用 `applyNarrativeLayer`，对 `--fake` 模式同样生效（纯确定性，
  无需真实 LLM/图像 key）。
- `applyNarrativeLayer` 内部：
  1. 读 `runDir/world-design.json`，调用 `orchestrator/src/world-design-utils.mjs` 的
     `normalizeWorldDesign()`（**复用其导出函数、不重新实现**其 factions/worldBlurb/
     mainQuestChain/personalGoal 的确定性兜底与校验逻辑——与 `spec/029`/`WX-STORY-REQ-001~004`
     完全同一套确定性库 `orchestrator/src/faction-library.mjs`/`personal-goal-library.mjs`）。
  2. 读回 `build-world.mjs` 已写好的 `<worldDir>/config/characters/characters-index.json`
     （`[{id,name,mapId}]`，与 `world-design.characters` 数组顺序一致），按下标对齐（并以
     `name` 兜底校验）构建 `设计期占位 id(char_N) -> 最终 id(npc_<slug>)` 映射——两套 id 空间
     完全独立（`build-world.mjs#characterId()` 与 `normalizeWorldDesign` 内部的 `char_${i+1}`
     占位兜底互不相干），必须显式重映射，否则复现 `spec/029` 已修复过的"主线任务 giverId 指向
     游戏里不存在的角色"悬空引用 bug 类。
  3. 经映射写 `<worldDir>/config/quests.json`（`{mainQuestChain: QuestDraft[]}` 形状，字段与
     `orchestrator/src/config-generator.mjs#writeQuestsConfig` 逐字段同构：`id` 确定性拼出、
     `rewardGold` 固定公式、`prerequisiteQuestId` 单向链，首段为 `null`；映射不到的段整体丢弃）。
  4. 给每个 `<worldDir>/config/characters/<id>.json` 追加 `faction`/`personalGoal` 字段（形状
     与 `server/src/types/character.ts` 的 `CharacterProfile.faction`/`.personalGoal` 一致）。
  5. 给 `<worldDir>/config/world.json` 的 `metadata` 追加 `factions`/`worldBlurb`（与
     `config-generator.mjs` 把这两个字段放进单图世界 `world.json.metadata` 的既定位置一致）。
- **原决策（已被下方 2026-07-05 追加变更取代）：** 不改链路 C 自身的 LLM 提示词文件
  （`generators/worldgen/prompts/worldgen-step*.md`）——叙事层完全依赖 `normalizeWorldDesign`
  的确定性兜底路径生效，不要求链路 C 的设计层提示词产出 factions/worldBlurb/mainQuestChain/
  personalGoal 字段。**现状：** 已按当时留出的升级点激活——`worldgen-step1-design.md` 现在会
  要求 LLM 主动产出这四个字段（角色无独立 `id` 字段，改用 `char_${序号}` 位置占位 id 供
  `giverId`/`targetId`/`personalGoal.targetId` 引用，与 `normalizeWorldDesign` 内部分配的
  设计期占位 id 方案完全一致）。`normalizeWorldDesign` 的校验/规整逻辑原样接纳合法值，不合法
  （字段缺失/数量越界/引用悬空）时逐项独立回退确定性库——`applyNarrativeLayer`/`narrative.mjs`
  零改动，行为完全符合本节原有验收标准（WX-GEN-AC-020a-d）。
**验收：**
- WX-GEN-AC-020a：`--fake` 模式下生成一个 2×2 网格世界，`config/world.json` 的
  `metadata.factions` 为 2-3 项、字段齐全非空，`metadata.worldBlurb` 为非空字符串。
- WX-GEN-AC-020b：同一世界的 `config/quests.json` 的 `mainQuestChain` 为 3-5 段，且**每一段的
  `giverId`/`targetId`（若存在）都能在 `characters-index.json` 的 `id` 集合里找到**（无悬空
  引用——这条断言专门用来捕获"设计期占位 id 未重映射"这一类 bug）。
- WX-GEN-AC-020c：该世界的每个 `config/characters/<id>.json` 都含合法 `personalGoal` 字段
  （`text`/`type` 非空，`type` 为 `fetch`/`deliver`/`talk` 之一，`targetId`（若存在）指向
  `characters-index.json` 里的真实 id）。
- WX-GEN-AC-020d：确定性——同一 prompt + 网格尺寸 + density 两次独立生成（各自独立的
  `runDesign`→`runBuild`→`applyNarrativeLayer`），两次产出的 `factions`/`worldBlurb`/
  `mainQuestChain`/每个角色的 `personalGoal`/`faction` 逐字段一致。
**测试映射：** WX-GEN-TEST-020（`test/create-grid-world-narrative.test.ts`，纯离线确定性，进
CI）——覆盖 AC-020a/b/c/d，另含一条经 `server/src/utils/config-loader.ts` 加载视角的独立复核
（`loadMainQuestChain()`/`loadCharacterProfiles()` 读出的主线引用同样无悬空引用）。
**证据要求：** `npx vitest run test/create-grid-world-narrative.test.ts` 全绿日志；`npm run
verify` 全绿（回归门禁，见变更记录里记录的前后测试计数）。

**已修复（曾记录为已知缺口，复核后确认已解决）：** 集成测试过程中一度发现
`server/src/utils/config-loader.ts` 的 `normalizeCharacterProfile()` 不读取角色档案 JSON 里的
`faction`/`personalGoal` 字段，导致 `seedPersonalGoalQuests` 收不到这两个字段。复核当前工作树
（该文件同一会话内的另一处工作已修复此问题：`normalizeCharacterProfile()` 现含
`faction: typeof raw.faction === "string" && raw.faction ? raw.faction : undefined` 与
`personalGoal: normalizePersonalGoal(raw.personalGoal)` 两行）确认已端到端生效——对本 spec
生成的网格世界实测 `loadCharacterProfiles()` 读出的 profile 100% 带有 `faction`/`personalGoal`
（见 `test/create-grid-world-narrative.test.ts` 的"真正落库"用例，经真实 `seedPersonalGoalQuests`
播种出 >0 条个人支线任务）。此处保留记录仅为交代排查过程，无需后续任务。

## 4. 证据要求（统一）

- 纯函数单测：`npx vitest run test/create-grid-world.test.ts` 全绿日志（覆盖 WX-GEN-AC-017*、
  WX-GEN-AC-018c、WX-GEN-AC-019a/b）。
- 离线端到端命令行运行日志：`node generators/worldgen/create-grid-world.mjs "..." 2 2 --fake
  --world-id=<临时id>` 的完整 stdout（含四步各自的完成打印）+ 产物目录 `output/worlds/<临时id>/`
  的 `ls`/`tree` 结构核验，确认与 §2 描述的 bundle 结构一致。
- 真实（非 fake）小规模运行日志（env 门控，需 `APIMART_API_KEY`/`ORCHESTRATOR_API_KEY`，
  不进 CI）：一次 2×2 真实运行（设计层可真实 LLM 或确定性兜底均可、出图层必须真实调用至少验证
  链路可用）+ 对该产物运行 `generateAllCharacterSprites` 生成至少 1 个真实角色精灵，记录
  生成的 `spritesheet.png` 文件大小/尺寸作为产出证明（不要求对每个角色都实际花费真实 API 调用，
  一个真实角色即可证明参数拼装/子进程调用/落盘路径全部正确）。
- 服务端联调证据：用生成的 bundle（真实或 fake 均可）起服务端，`curl` 或等价方式核验
  `GET /api/world/time`、`GET /api/characters` 返回 200，日志留存（命令、退出码、UTC 时间）。
- 追加 `harness/requirement-traceability.json` 中 `WX-GEN-REQ-017/018/019` 三条记录
  （`status`、`acceptanceCriteria`、`tests`、`evidence` 字段）。

## 变更记录
- 2026-07-05：新增 spec/030（用户决策：一句话 + 网格尺寸一条命令产出完整可玩像素多图世界，
  收口既有链路 C 四步管线 + 补上此前缺失的真实角色精灵生成步骤），`WX-GEN-REQ-017/018/019`。
  与本仓库同期的 quest/faction/personalGoal 叙事层工作（`spec/029`）相互独立、留出干净的集成点
  （下一阶段可在 `create-grid-world.mjs` 产出的 bundle 上，比照 `orchestrator/src/index.mjs`
  主管线的方式接入 `normalizeWorldDesign` 的势力/世界简介/主线任务/个人目标扩展字段）。
- 2026-07-05（同日追加）：落地上一条留出的集成点，新增 `WX-GEN-REQ-020`——
  `generators/worldgen/narrative.mjs`（`applyNarrativeLayer`）把 `spec/029`/`WX-STORY-REQ-001~004`
  的势力/世界简介/主线任务大纲/个人目标接入链路 C 网格世界管线，`create-grid-world.mjs` 在
  `runBuild()` 之后调用。完全复用 `orchestrator/src/world-design-utils.mjs`/`faction-library.mjs`/
  `personal-goal-library.mjs` 的既有确定性逻辑，不改 `design.mjs`/`build-world.mjs`/链路 C 提示词。
  新增 `test/create-grid-world-narrative.test.ts`（7 用例，含一条经 `bootstrapOfflineWorld` 真实
  落库/接取验证）。集成过程中一并发现并确认（同会话内另一处工作）修复了
  `server/src/utils/config-loader.ts` 遗漏读取 `faction`/`personalGoal` 字段的既有缺口（见 §5
  "已修复"记录）。`npm run verify`：149 files / 1177 tests 全绿（较此前 148/1170 净增 1 文件
  7 用例）。
- 2026-07-05（同日再追加）：激活 §5 当时留出的升级点——`generators/worldgen/prompts/
  worldgen-step1-design.md` 现直接要求 LLM 产出 factions（2-3 项）/worldBlurb/mainQuestChain
  （3-5 段）/每个角色的 personalGoal，与世界主题贴合（不再是通用兜底模板）。因链路 C 的
  `characters[]` 无独立 `id` 字段，新增"角色引用规则"要求 LLM 用位置占位 id `char_${序号}`
  （1-indexed）填 `giverId`/`targetId`，与 `normalizeWorldDesign` 内部分配的设计期占位 id
  方案（`orchestrator/src/world-design-utils.mjs` 第 411-420 行）严格对齐。**不改**
  `design.mjs`/`build-world.mjs`/`narrative.mjs` 任何代码，只改提示词文本——`normalizeWorldDesign`
  的校验逻辑原样生效：LLM 给出合法值则采用，缺失/越界/悬空引用则逐项独立回退
  `faction-library.mjs`/`personal-goal-library.mjs` 确定性库，不抛错、不产出半成品，完全符合
  WX-GEN-AC-020a-d 与 WX-STORY-AC-001c 既有验收标准（无需新增验收标准/新 Requirement ID）。
  `--fake` 离线路径（`buildFakeWorldDesign`）不读提示词文件，不受影响，`test/create-grid-world*.
  test.ts` 全绿维持不变。真实 LLM（DeepSeek `deepseek-chat`）人工核验：给定"中世纪魔幻边境小镇，
  指环王式史诗奇幻……"描述 + 2×2 网格 + density=1.2，产出的势力/主线任务/个人目标均与人类/精灵/
  矮人边境小镇的世界观贴合，不再是"官府/江湖帮派/行商会"泛用模板（详见对话记录，未落盘为
  正式证据目录——如需生成 Phase 收口证据可另起 Task）。
- 2026-07-05（同日第三次追加）：响应用户"2×2 地图每格 3 个人物"的显式密度需求，改了两处：
  (1) `design.mjs#computeCounts` 的 `characterCount` 上限从 `blockCount*2` 放宽到
  `blockCount*4`（绝对硬顶 `min(_,24)` 不变，仍是控制真实精灵图 API 调用量的安全网）；
  (2) `worldgen-step3-layout.md`（布局层提示词）此前硬编码"每格 1-2 个角色"，与 `density` 提高
  后期望的更高总数矛盾——改为 `design.mjs` 把 `characterCount`/`charactersPerCell`
  （`Math.round(characterCount/blockCount)`）作为模板变量传入，提示词按实际比例要求"尽量接近
  平均值、允许 ±1 浮动"，不再是写死的 1-2。两处均是纯公式/提示词调整，`design.mjs`/
  `narrative.mjs` 的其余逻辑、`build-world.mjs`、`test/create-grid-world*.test.ts`
  （20 用例全绿）不受影响——`computeCounts`/`characterCount` 此前无任何测试按名断言旧上限值，
  确认放宽是安全的。真实 LLM 核验：`density=3` → 2×2 网格产出 12 名角色（`computeCounts(2,2,3)
  = {blockCount:4, characterCount:12}`），布局层实际分布 3/3/4/2（允许的 ±1 自然浮动内，非严格
  的逐格恰好 3 人——若未来需要"逐格精确 N 人"的硬保证，需要在 `validateLayout` 之后加一个不改变
  锚定角色所在格的确定性再平衡后处理步骤，本次未做，属已知限制）。`npm run verify`：
  149 files / 1177 tests 全绿，与放宽前持平。
