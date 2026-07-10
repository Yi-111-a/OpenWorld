# spec/033 — "一句话创建世界"改接链路 C（`create-job-manager.ts`）

- 状态：approved
- 关联：`server/src/core/create-job-manager.ts`（本 spec 主要改动文件）、`server/src/api/routes/
  worlds-create.ts`（路由层，零改动——`startJob`/`getSnapshot`/`cancelJob` 接口不变）、
  `client/src/ui/pages/CreateWorldPage.tsx`（客户端 `/create` 页面，本 spec 只做提示文案调整，
  不改交互结构）、`generators/worldgen/create-grid-world.mjs`（链路 C 一键 CLI，spec/029/030 已验证，
  `WX-GEN-REQ-017/018/019/020`）。
- 背景（不要重新排查，已通过真实运行确认）：
  - `create-job-manager.ts` 的 `startJob()` 目前 spawn 的是 upstream 原版
    `orchestrator/src/index.mjs`（design→art+审查循环→character 精灵→config），这条路径**从未被本
    fork 的任何 spec/Requirement 覆盖过**（`harness/requirement-traceability.json` 检索确认零命中）。
  - 该路径在当前环境下**必现两个真实故障**（非偶发，已用真实 `POST /api/worlds/create` 请求复现并
    读取 `logs/generation.log` 确认）：
    1. 角色精灵图 100% 失败——走的是 Image Gen **Edit** API，而 `.env` 配置的
       `IMAGE_GEN_MODEL=doubao-seedream-5-0-260128`（`IMAGE_GEN_PROVIDER=volcengine-ark`）不支持
       该 API（`does not support this api` 400 错误）。
    2. 地图生成的 Vision 审查环节 4 次重试全部 `fetch failed`——`VISION_BASE_URL` 指向 Google AI
       Studio，服务端 Node 进程未走代理，域名不可达；每次创建世界因此多空转约 3 分钟且地图最终
       "未经审查"降级完成。
  - 链路 C（`create-grid-world.mjs`，`spec/029`/`spec/030` 已验证，产出过 `daguanyuan-play`/
    `grid-bianjing`/`cyberpunk-play` 等真实可玩世界）**不依赖以上任一故障点**：
    - `generators/worldgen/art.mjs` 的图片生成默认读 `APIMART_*` 系列 env（`APIMART_API_KEY`/
      `APIMART_MODEL`，默认 `gpt-image-2`），与 `IMAGE_GEN_*` 完全独立，且**全程无 Vision 审查
      调用**（已确认 `art.mjs` 源码零 `VISION_` 引用）。
    - 角色精灵图由 `create-grid-world.mjs` 显式以 `--sprite-provider=apimart` 调用
      `generate-world-npc.mjs`，同样不经 `IMAGE_GEN_*`。
    - 本机 `.env` 已配置 `APIMART_API_KEY`（真实可用，此前造石门关/汴京等世界均已验证）。
  - 链路 C 是**开放式**设计层（`design.mjs` 的 `runDesign` 由 LLM 直接产出任意场景的结构化
    `WorldDesign`），不是"结构先行"管线（`structure-pipeline.mjs`，仅 5 个手写主题注册表，无法
    承接任意一句话）——两者不可互换，用户已在本 spec 撰写前的讨论中确认选择链路 C。
- 红线沿用：LLM/图像输出永不直接改权威状态（链路 C 本就只产 `output/worlds/<worldId>/` bundle
  目录，服务端加载照常经既有 `config-loader`/`CharacterManager` 校验）；离线可验证（`--fake` 对应
  `WORLDGEN_FAKE=1`，本 spec 新增测试全部走这条路径，不发真实网络请求）；不破坏既有能力（
  `worlds-create.ts` 路由契约、`CreateJobEvent`/`CreateJobSnapshot` 类型形状、SSE 事件流机制
  全部不变，客户端无需感知后端换了管线）。

## 1. `create-job-manager.ts` 改接链路 C（WX-CREATE-REQ-001）

### WX-CREATE-REQ-001 spawn 目标从 orchestrator 换成 create-grid-world.mjs
**状态：** approved
**描述：**
- `ORCHESTRATOR_ENTRY` 常量改指向 `generators/worldgen/create-grid-world.mjs`（保留旧常量名或
  重命名为 `CREATE_GRID_WORLD_ENTRY`，取更清晰的后者）。
- 新增纯函数 `gridSizeForSizeK(sizeK: 1 | 2 | 4): { cols: number; rows: number }`：
  `1 → {cols:1, rows:1}`（单场景，最快）、`2 → {cols:2, rows:2}`（默认）、`4 → {cols:3, rows:3}`
  （大世界）。纯函数、无 IO，可单测穷举三个输入。
- `startJob()` 内 spawn 参数改为：
  ```
  spawn(process.execPath, [
    CREATE_GRID_WORLD_ENTRY,
    prompt,
    String(cols), String(rows),
    `--world-id=${worldId}`,
    "--sprite-provider=apimart",
  ], { cwd: WORLDSPARK_ROOT, env: {...process.env, FORCE_COLOR:"0"}, stdio:[...] })
  ```
  其中 `worldId` 由 `startJob()` 自己确定性拼出（`world_<ISO时间戳去除非法字符>`，镜像旧代码从
  orchestrator stdout 解析 `World ID: world_xxx` 的命名习惯，但改成**主动生成再传入**而不是从
  子进程输出反解——更可靠，不依赖对方日志格式）。`keepArtifacts` 参数：链路 C 没有对应的
  `KEEP_GENERATION_ARTIFACTS` 环境变量开关（它自己不删中间产物，跟旧 orchestrator 行为不同），
  该 flag 直接忽略即可（不透传、不报错，向前兼容旧调用方多传一个用不上的字段）。
- `MAP_IMAGE_SIZE_K` 环境变量不再传给子进程（链路 C 不认这个变量；`sizeK` 已经在服务端转换成了
  cols/rows 位置参数）。
**验收：**
- WX-CREATE-AC-001a：`gridSizeForSizeK(1/2/4)` 三个输入分别返回 `{1,1}`/`{2,2}`/`{3,3}`。
- WX-CREATE-AC-001b：`startJob()` 拼出的子进程命令行第一个脚本参数是
  `generators/worldgen/create-grid-world.mjs` 的绝对路径（而非 `orchestrator/src/index.mjs`），
  且含 `--sprite-provider=apimart`（注入依赖，测试用假 `spawnFn` 断言实际传入的 `argv`）。
**测试映射：** `test/create-job-manager.test.ts`（新增或扩展既有文件——若无既有文件，新建）。

## 2. 进度解析改配链路 C 的日志格式（WX-CREATE-REQ-002）

### WX-CREATE-REQ-002 parseProgress() 识别 `(N/5)` 步骤序号 + 产物文件读回
**状态：** approved
**描述：**
- `create-grid-world.mjs` 的实际控制台输出格式（已读源码确认，非猜测）：
  ```
  [create-grid-world] (1/5) 设计层 runDesign …
  [create-grid-world] ✓ 设计完成 —— 地块=X 角色=Y
  [create-grid-world] (2/5) 出图层 runArt …
  [create-grid-world] ✓ 出图完成 —— tiles/ + stitched.png
  [create-grid-world] (3/5) 碰撞层 runCollision …
  [create-grid-world] ✓ 碰撞完成 —— walk/cell_R_C/05-walkable-grid.json
  [create-grid-world] (4/5) 组装层 runBuild …
  [create-grid-world] ✓ 组装完成 —— <worldDir>
  [create-grid-world] (4.5/5) 叙事层 applyNarrativeLayer …
  [create-grid-world] ✓ 叙事层完成 —— 势力=X 主线段数=Y 个人目标=Z
  [create-grid-world] (5/5) 角色精灵生成 generate-world-npc.mjs …
  [create-grid-world] 生成角色精灵 <id>（<name>）…         （每个角色一行，重复 N 次）
  [create-grid-world] ✓ 角色精灵完成 —— X/Y 成功
  [create-grid-world] ========== 全链路完成（Ns）==========
  ```
- `parseProgress()` 改为匹配：
  - `\[create-grid-world\]\s+\((\d+(?:\.5)?)\/5\)\s+(.+)` → `phase` 事件（`(1/5)`~`(5/5)`，`4.5`
    映射到 phase 4 的一个 `step` 事件而非独立 phase，客户端 4 阶段步进条不用改）。
  - `\[create-grid-world\]\s+生成角色精灵\s+(\S+)（(.+?)）…` → `step` 事件（角色精灵子进度，
    `label` 用角色名）。
  - 不再依赖任何 `World ID:`/`[WorldDesigner] Designed world:`/`[ConfigGenerator]` 文本解析——
    这些字段一律在 `finishSuccess()` 时**直接读取磁盘产物**：`output/worlds/<worldId>/config/
    world.json` 的 `worldName` 字段（若文件缺失或解析失败，`worldName` 留 `null`，不阻断
    `job_done`，镜像既有"落盘失败不隐藏错误但不阻断"纪律）。
**验收：**
- WX-CREATE-AC-002a：喂入上述真实日志逐行样例（`test/fixtures/` 下新增一份，来自本 spec 撰写
  时抓取的真实运行输出脱敏后的片段），`parseProgress()` 产生的事件序列 phase 依次为
  1→2→3→4→4(narrative step)→5，不出现 `undefined`/`NaN`。
- WX-CREATE-AC-002b：子进程成功退出（exit code 0）后，`finishSuccess()` 从
  `output/worlds/<worldId>/config/world.json` 读到的 `worldName` 出现在最终 `job_done` 事件里。
- WX-CREATE-AC-002c：`config/world.json` 缺失（模拟异常）时 `worldName` 为 `null`、不抛错、
  `job_done` 仍正常发出。
**测试映射：** `test/create-job-manager.test.ts`。

## 3. 离线集成测试：真实 `--fake` 子进程全链路验证（WX-CREATE-REQ-003）

### WX-CREATE-REQ-003 端到端起一个真实 `--fake` 子进程验证事件流
**状态：** approved
**描述：**
- 新增一个集成测试：调用 `createJobManager.startJob({prompt, sizeK:1, keepArtifacts:false})`
  但通过测试专用入口注入 `--fake` flag（`startJob` 的 `params` 新增可选内部字段或测试直接调用一个
  导出的 `buildSpawnArgs()` 纯函数拼 argv 后手动加 `--fake` 再验证——具体走哪条注入路径由实现时
  决定，取现有代码里"改动最小"的一条，不强制新增公开 API 表面），真实 spawn 一个
  `WORLDGEN_FAKE=1` 的 `create-grid-world.mjs` 子进程（离线确定性、零网络请求、几秒内完成），
  断言：
  - 事件流最终收到 `job_done`（不是 `job_error`）。
  - `output/worlds/<worldId>/config/world.json` 真实存在于磁盘（真实文件系统断言，非 mock）。
  - 测试结束清理生成的 `output/worlds/<worldId>/` 目录（不留测试残留）。
**验收：**
- WX-CREATE-AC-003a：上述真实子进程集成测试通过，全程无网络请求（`--fake` 保证）。
**测试映射：** `test/create-job-manager.test.ts`。
**证据要求：** 测试全绿日志 + 一次真实（非 `--fake`）`POST /api/worlds/create` 请求跑到
`job_done` 的完整 `generation.log`（脱敏后存证据目录）+ `npm run verify` 回归全绿。

## 4. 客户端提示文案微调（WX-CREATE-REQ-004）

### WX-CREATE-REQ-004 "精度"选择器文案改为"世界规模"
**状态：** approved
**描述：**
- `CreateWorldPage.tsx` 的 `SIZE_OPTIONS`（当前 `1K/2K/4K` + `~30-160k tokens` 估算）语义已经
  不对——链路 C 的 `sizeK` 现在对应网格规模（1×1/2×2/3×3），不是图片分辨率，估算文案也不再是
  token 数（链路 C 出图走图像 API 按次计费，不是 LLM token 计费）。改为：
  `1 → "1×1"（单场景，最快）`、`2 → "2×2"（默认，小镇规模）`、`4 → "3×3"（大世界）`，
  估时用真实量级的粗略提示（如"~1-2 分钟" / "~2-4 分钟" / "~4-8 分钟"，标"预估"而非精确值，
  避免"基本支持"式无法验证表达——这里是给用户的粗略预期，不是验收断言）。
- 仅改 i18n 文案 key 对应的字符串内容与 `SIZE_OPTIONS` 数组里的展示文本，不改
  `CreateJobSizeK`（保持 `1|2|4`，服务端 `gridSizeForSizeK` 负责语义转换）、不改交互结构。
**验收：**
- WX-CREATE-AC-004a：三个选项展示文案不再包含"K"或"tokens"字样，改为网格规模描述。
**测试映射：** 人工视觉核对（纯文案改动，不新增自动化测试，镜像既有 i18n 文案改动的验证方式）。

## 变更记录
- 2026-07-10：新增 spec/033。用户反馈"`/create` 界面用不了"，排查确认根因是该功能从未纳入本 fork
  的 spec 体系、仍在跑 upstream 原版 orchestrator 管线，且当前环境下必现两个配置故障（图片 Edit
  API 不支持、Vision 审查网络不可达）。讨论后用户明确选择改接链路 C（而非"结构先行"管线——
  该管线主题注册表仅 5 种、无法承接任意一句话，经讨论确认不适用）。
- 2026-07-11：实现完成后用一次真实（非 `--fake`）`POST /api/worlds/create` 请求做主代理独立验证，
  发现子代理实现遗漏的真实 bug：`create-job-manager.ts` 沿用旧代码"spawn 前就同步建好日志文件、
  运行过程中逐行 append"的策略，但 `build-world.mjs`（链路 C Step 4·组装层）会
  `rmSync(worldDir, {recursive:true})` 整个世界目录再重建——这会把 spawn 前预创建的
  `logs/generation.log` 连同目录一起清空，job 结束时该文件完全不存在（真实请求复现确认，
  `--fake` 集成测试当时未覆盖到这一点，因为它只断言了 `config/world.json` 存在）。收口方式：
  运行期只把格式化日志行攒在内存 `job.persistLines`（不再逐行落盘），只在 `finishSuccess`/
  `finishError`（子进程已 close、`rmSync` 早已执行完毕）时一次性 `flushPersistedLog()` 写盘；
  同时给 `test/create-job-manager.test.ts` 的 `--fake` 集成测试补上日志文件存在性断言作为回归
  守卫。修复后重跑该测试（真实 spawn 子进程，非 mock）与全量测试套件确认绿。
