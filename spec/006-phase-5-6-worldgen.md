# 006 — Phase 5（精美真实地图管线）+ Phase 6（无缝 2×2 大世界）

把"一句话→精美地图"正式做成**可复用、env 门控、可降级**的出图管线（Phase 5），并在其上拼出
**无缝 2×2 连续大世界**（Phase 6）：四块地图美术在接缝处道路连续对齐、主路贯通、可经既有边缘门/世界地图穿行。
决策见 ADR-0006。

**总红线：**
- **LLM / 视觉模型永不直接改权威状态**（`WX-SEC-REQ-001`）：art 指令、出图、审查、接缝条件生成全部只产**美术皮肤**，
  碰撞/可走/区域/门/落点仍来自确定性 walkable grid 与世界图。
- **离线可验证**：`npm run verify`（无 LLM/图像 key、无外网）全绿；真实出图/审查/接缝条件生成 **env 门控、可降级、不进 CI、不泄漏 key/原始响应**。
- **确定性主线进 CI 逐字节复现**：2×2 拼装/碰撞导出/路网/portal 由纯函数生成，同输入逐字节一致。
- **不破坏 Phase 0–4**：单图世界（`maps:[一个]`）与既有多图穿行行为不变；穿行**零改动复用 Phase 2**。

---

### WX-GEN-REQ-001 设计层：世界/功能区 → 一句 art 指令（DeepSeek + 确定性回退）
**状态：** approved
**描述：** 新增纯设计层，把"世界设定 + 某张图的功能/风貌"浓缩成**一条 art 指令**（仅画风 + 构图 + 配色/氛围），
作为 `step1-map-generation.md` 模板的 `{{userPrompt}}`。指令**不得含人物、剧情、文字**。
在线走 DeepSeek（`ORCHESTRATOR_*`，`design-art-directive` 提示词）产 `{ directive }`；
无 key / `WX_OFFLINE=1` / 调用失败 → 回退**确定性模板指令**（同输入逐字符一致）。输出经 `sanitizeDirective` 清洗，剔除人物/文字类违禁词。
**验收：**
- WX-GEN-AC-001：①离线对同一 `(world, map)` 两次 `buildArtDirective` 返回**逐字符一致**且非空字符串；
  ②返回串经 `sanitizeDirective` 后**不含**违禁词集合（如 `人物/角色/character/people/文字/text/字`）；
  ③在线设计失败（注入抛错的 chat 替身）时**回退到确定性指令、不抛异常**。
**测试映射：** WX-GEN-TEST-001
**证据要求：** 设计层单测报告 + 离线 `verify` 日志。

### WX-GEN-REQ-002 出图：art 指令套原版模板 → Seedream（env 门控）
**状态：** approved
**描述：** art 指令经既有 `buildMapPrompt(directive, opts)` 套入原版 `step1-map-generation.md`（17 条硬规则：
正上方俯视 / 单一统一画风 / 不杂乱 / 无人物无文字 / 路面不被遮挡 / 可进入建筑横切露室内 / 边界清晰…），
再交既有 `generateImage`（火山 Seedream）出图。真实出图 **env 门控（需 `IMAGE_GEN_*`）、不进 CI**；无 key 即跳过、保留程序化背景。
**验收：**
- WX-GEN-AC-002：①`buildMapPrompt(directive)` 产出的提示词**包含**该 art 指令文本，且**包含**原版模板的关键硬约束标记
  （"正上方"/"俯视" 与 "无人物"/"无文字" 同时出现）；②无 `IMAGE_GEN_API_KEY` 时出图入口**返回跳过信号、不发任何网络请求、不抛**。
**测试映射：** WX-GEN-TEST-002
**证据要求：** 提示词拼装单测 + 无 key 跳过单测。真实出图样例为 env 门控手动证据（不进 CI）。

### WX-GEN-REQ-003 视觉审查重出循环（Gemini，可降级，≤3 次）
**状态：** approved
**描述：** 每张图出完，用 **Gemini 看图**评审，返回 JSON `{ pass:boolean, issues:string[], promptAdjustments:string }`
（判据：正上方俯视 / 无文字 / 路面不被遮挡 / 贴合场景 / 可进入建筑横切露室内 / 边界清晰）。
不过 → 把 `promptAdjustments` **追加进提示词重出**，最多 **3 次出图**；到达上限仍不过 → **降级接受**最后一版。
Gemini 失败 / 无 key / 响应不可解析 → **视为通过、降级、不抛、不泄漏 key/原始响应**。
重出循环为**依赖注入纯编排**（`bakeWithReview({ genImage, reviewImage, maxAttempts })`），离线用替身可完整验证行为。
**验收：**
- WX-GEN-AC-003：①替身审查前 N−1 次返回 `pass:false`、第 N 次 `true` → `bakeWithReview` 恰好出图 N 次、采用第 N 版、`accepted=true`；
  ②替身恒 `pass:false` → 出图次数 `== maxAttempts`、采用最后一版、`accepted=false`（降级），**不抛**；
  ③每次重出的提示词都**追加了上一次的 `promptAdjustments`**（提示词随轮次增长且含调整文本）；
  ④`reviewImage` 替身抛错时该轮**降级为通过**（`degraded=true`），整体不抛；
  ⑤`reviewMapImage` 在无 `VISION_API_KEY` 时**不发网络请求**、返回 `{ pass:true, degraded:true }`。
**测试映射：** WX-GEN-TEST-003
**证据要求：** 重出/降级行为单测（替身）+ 离线 `verify` 日志。

### WX-GEN-REQ-004 贴合：缩放为背景皮肤（碰撞仍来自 walkable grid）
**状态：** approved
**描述：** 出图结果用 `sharp` 缩放到目标地图世界尺寸覆盖 `06-background.png`；**碰撞/可走不变**（仍由 `05-walkable-grid.json` 决定）。
缩放尺寸由 `arkSizeForWorld(W,H)`（≥Seedream 像素下限、同比例、16 对齐）确定；保留 `*.procedural.png` 程序化备份以便回退。
**验收：**
- WX-GEN-AC-004：①`arkSizeForWorld(W,H)` 对给定世界尺寸返回**像素总数 ≥ 3,686,400、长宽均为 16 的倍数、长宽比与 `W:H` 偏差 < 1%**，同输入逐字段一致；
  ②给定一张任意尺寸源图，缩放贴合后输出 PNG 的像素尺寸**精确等于** `(W,H)`，且**不修改** walkable grid 文件字节。
**测试映射：** WX-GEN-TEST-004
**证据要求：** 尺寸计算 + sharp 贴合单测（碰撞文件字节不变对照）。

### WX-MAP-REQ-008 无缝 2×2 大世界确定性拼装（进 CI 逐字节复现）
**状态：** approved
**描述：** 新增确定性 2×2 拼装器：把四块（`q_0_0`/`q_0_1`/`q_1_0`/`q_1_1`，按 `行_列`）block 设计排成 2×2，
每块自成一张地图（自带 `worldSize/walkable/regions/mainAreaPoints/背景`），在**相邻块的接缝边凿通可走主路**并落 portal，
`mapGraph` = 4 条无向邻接（东↔西、南↔北）共 8 条有向边，双向连通；每块放若干 NPC + `vendors.json`（复用 Phase 3）。
复用既有 `writeMultiMapWorld`（离线确定性合成 + `solvePortals`），不引入挂钟/随机。无 key 时背景为程序化图（Phase 5 真实皮肤为可选叠加）。
**验收：**
- WX-MAP-AC-008：①`buildQuadMapDesign` 产出 **4 张地图** + **mapGraph 含 4 条无向邻接（8 有向边）**，边的 `fromSide/toSide` 对位正确
  （水平邻块 east↔west、垂直邻块 south↔north），且 4 图从任一图出发**全连通**；
  ②`writeQuadWorld` 写出的 bundle 每块含 `06-final.tmj + 06-background.png + 05-walkable-grid.json`，且 `config/world.json` 含 `maps.length===4`、`mapGraph.length===8`、`vendors.json` 存在；
  ③每块的全部 portal 落点格在该块**同一最大连通可走块**内（接缝主路 BFS 连通、落点在路上）；
  ④同一 quad 设计两次 `writeQuadWorld` 到不同目录，`06-final.tmj / 05-walkable-grid.json / 06-background.png` **逐字节一致**。
**测试映射：** WX-MAP-TEST-008
**证据要求：** 2×2 拼装单测（拓扑/连通/字节一致）+ bundle 清单。

### WX-MAP-REQ-009 无缝条件生成（FrameRonin 式邻块条件 + 接缝审查，env 门控、不进 CI）
**状态：** approved
**描述：** 真实出图路径：先出 `(0,0)` 块（Phase 5 管线）；再**以已生成邻块为参考条件生成**相邻块——
取邻块朝向本块那条边的窄条作参考，要求"道路/河渠/街区在接缝处完全对齐、自然延续，画风/配色/比例一致"；
顺序 `(0,0)→(0,1)→(1,0)→(1,1)`（最后一块同时贴左块右缘 + 上块下缘）。用 Seedream 的 `editImage`（参考图编辑）。
Gemini 审查在 Phase 5 判据外**额外校验"接缝是否对齐"**，不过则追加意见重出（≤3）。整段为**依赖注入纯编排**
（`generateSeamlessQuad({ genFirst, conditionNext, reviewSeam })`），离线用替身完整验证编排；真实路径 env 门控、可降级、不进 CI、不泄漏 key。
**验收：**
- WX-GEN-AC-009：①`generateSeamlessQuad` 严格按 `(0,0)→(0,1)→(1,0)→(1,1)` 生成，首块走 `genFirst`、其余走 `conditionNext`；
  ②每个非首块的 `conditionNext` **收到其全部已生成邻块的参考条**（`(1,1)` 收到左块与上块两条）；
  ③`reviewSeam` 替身前 N−1 次判接缝不对齐、第 N 次对齐 → 该块恰条件生成 N 次、采用第 N 版；恒不对齐 → 次数 `== maxAttempts`、降级采用最后一版、不抛；
  ④`extractEdgeStrip(buf, side)` 对四个朝向各裁出该侧窄条（注入替身 sharp，断言裁切区与边对应）。
**测试映射：** WX-GEN-TEST-009
**证据要求：** 接缝条件生成编排单测（替身：顺序/参考条/重出/降级）+ 边条裁切单测。真实 2×2 接缝样例为 env 门控手动证据。

### WX-MAP-REQ-010 2×2 穿行复用 Phase 2（接缝主路连通 + 落点在路 + 单图兼容）
**状态：** approved
**描述：** 2×2 世界**零改动复用 Phase 2** 的服务端多图加载 + `/api/travel` + 客户端边缘门/世界地图穿行：
从一块走门/经世界地图切到相邻块，落点在接缝主路上、与路网连通、不弹回；其余角色不漂移；切图后该块 AI 照常、自由移动仍有效。
单图世界与既有双图世界行为不变。
**验收：**
- WX-MAP-AC-010：①把 `writeQuadWorld` 产物作为世界加载，`config/world.json` 经服务端既有加载器规整出 4 个 map、各自 locations/walkable/角色按 `mapId` 归属；
  ②Playwright（env 门控）下经世界地图在 4 块间穿行可达、落点靠近目标块接缝门、切图后自由移动仍有效（右移 x 增大）；
  ③Phase 1 单图 e2e 与 Phase 2 双图 e2e 回归不变（多图分支均 guard，单图走根路径不变）。
**测试映射：** WX-MAP-TEST-010
**证据要求：** bundle 加载规整单测（4 图/角色归属）+ 2×2 穿行 Playwright 截图（env 门控）+ 离线 `verify` 全绿日志。

---

## v2（布局优先大地图 + 同源碰撞 + 协调提示词 + Ark 图生图）

起因：v1 实跑发现三问题——(1) 每块仅 100×64@tile16（约真实地图 1/10 格），4 块仍嫌小；
(2) 碰撞用合成网格、与 AI 画面无关 → 可穿河穿墙（无真实碰撞体积）；(3) 每块各问一次 LLM、各画各的 → 四种画风、接缝乱。
用户拍板：碰撞=**A 布局优先 + B 颜色精修**；每块放大到 **344×192@tile8（2752×1536）**；接缝=**协调提示词 + 再接通 Ark 图生图条件生成**。
方案核心：一份确定性**块布局当唯一真值**（路网/缝路/水/建筑/树）→ 同源导出碰撞 + 程序化背景（所见即所走）→ 把布局讲给 LLM 产**协调指令**照着画 → 大尺寸出图贴皮。

### WX-MAP-REQ-011 布局优先大地图 + 同源碰撞（确定性、进 CI、逐字节复现）
**状态：** approved
**描述：** 每块用确定性 `solveBlockLayout`（**344×192@tile8**）产一份 typed 布局：中心十字主路 + 各**接缝边中点的缝路** + 河带（与主路相交处架桥）+ 若干建筑 footprint + 树丛，其余草地。
`deriveCollision(layout)` 同源导出碰撞（水/墙/树阻挡，路/桥/草/室内地板可走）；`renderLayoutBackground(layout)` 由**同一布局**渲染程序化背景（逐格与碰撞一致 → 所见即所走）。portal 落在缝路边中点格。无挂钟/随机、同输入逐字节复现。
**验收：**
- WX-MAP-AC-011：①`solveBlockLayout` 网格为 344×192、tile=8；碰撞阻挡格占比 ∈ [10%, 70%]（既非近乎空墙也非全阻——实测约 17%）；②每块全部缝路 portal 落点格在**同一最大连通可走块**内（缝路 BFS 连通、落点在路），且水/墙/树确实标为阻挡；③`renderLayoutBackground` 逐格颜色与碰撞类型一致（可走类↔非水墙树色）；④同一输入两次 `solveBlockLayout`/`renderLayoutBackground` 逐字段/逐字节一致。
**测试映射：** WX-MAP-TEST-011
**证据要求：** 布局/碰撞/连通/字节一致单测 + 大地图程序化背景样例。

### WX-GEN-REQ-005 协调多块提示词（画风圣经 + 边缘契约 + 确定性回退）
**状态：** approved
**描述：** 新增 `designCoordinatedPrompts(world, blocks, seams)`：**一次** DeepSeek 调用产 N 块**协调** art 指令——共享一份**画风圣经**（风格/配色/季节/俯视/tile 比例，全块一致），并把每块的**边缘契约**（哪条边有路/河出入、在边的相对位置）写进各自指令，使邻块接缝处道路/河自然延续。离线/无 key/失败 → 确定性回退（共享圣经 + 由布局派生的边缘描述）。输出经 `sanitizeDirective` 清洗。
**验收：**
- WX-GEN-AC-005：①离线对 N 块两次返回**逐字符一致**、长度 N、各非空且无违禁词；②N 块指令**共享同一画风圣经子串**（统一风格保证）；③每块指令**含其边缘契约描述**（至少出现该块每条接缝边的方位词与"路/河延续"语义）；④注入抛错的 chat 替身 → 回退确定性、不抛。
**测试映射：** WX-GEN-TEST-005
**证据要求：** 协调提示词单测（确定性/共享圣经/边缘契约/回退）。

### WX-GEN-REQ-006 颜色启发式碰撞精修（B，纯函数、离线可测）
**状态：** approved
**描述：** `refineCollisionByColor(baseCollision, pixels, opts)`：对返回图按**逐格主色**判定（蓝→水→阻挡；屋顶/深色块→建筑→阻挡；其余维持布局碰撞），与布局碰撞做**保守合并**（只新增阻挡、不打通既有阻挡，避免误判把墙变可走），并**保护缝路与 portal 格不被改为阻挡**（保连通）。纯函数、注入像素、离线可测；可降级（像素缺失/异常 → 原样返回布局碰撞）。
**验收：**
- WX-GEN-AC-006：①给定一张含明显蓝色水域的合成像素 → 对应格被标阻挡；②缝路/portal 格即便落在"疑似阻挡"色上也**保持可走**（连通不破）；③像素为空/尺寸不符 → 返回与输入布局碰撞**逐格相同**（降级不抛）。
**测试映射：** WX-GEN-TEST-006
**证据要求：** 颜色精修单测（水判阻挡/保护缝路/降级）。

### WX-MAP-REQ-012 Ark 图生图条件生成接通（FrameRonin 真无缝，env 门控、不进 CI）
**状态：** approved
**描述：** 给图像客户端的 `editImage` 增加**火山 Ark/Seedream 图生图分支**（参考图 + 指令 → 新图），用于 Phase 6 真实接缝条件生成（邻块边窄条为参考）。运行时**先探测能力**：一次试调失败/不支持 → 自动降级为"协调提示词 text-to-image"（WX-GEN-REQ-005），不抛、不卡。env 门控、可降级、不进 CI、不泄漏 key。
**验收：**
- WX-GEN-AC-012：①`buildArkEditBody(prompt, imageBuffer)` 产出含模型/参考图（image，base64 或 data-url）/尺寸的请求体，参考图字段非空；②`editImage` 在 `IMAGE_GEN_PROVIDER=volcengine-ark` 下走 Ark 图生图分支（注入 fake fetch 断言命中该分支与请求体）；③图生图调用抛错/不支持 → `generateSeamlessQuad` 经既有降级路径仍产四块（采用 text-to-image 回退），整体不抛。
**测试映射：** WX-GEN-TEST-012
**证据要求：** Ark 图生图请求体/分支命中单测（注入 fetch）+ 图生图失败降级单测。真实 Seedream 图生图样例为 env 门控手动证据。

### WX-MAP-REQ-013 整图切块无缝 + 有机布局形状（块内不突兀、块间无缝）
**状态：** approved
**描述：** 解决实跑可见的两类"缝"：(1) **块内硬直边**——程序化布局用矩形森林 / 笔直河带 / 网格村落，img2img 太忠实保留 → 改为**有机形状**（弯曲河 `riverCurveAt`、不规则林斑 blob、抖动散布村落、带缓弯的路）；保持缝路端点在边中点、连通、阻挡比与确定性不变。(2) **块间接缝**——相邻块各自出图边缘不连续 → 改为 `renderCombinedLayoutBackground` 把四块程序化背景拼成**一整张** 2×2 大图，env 门控下**一次 img2img → 等分切回 4 块**（同一张图切片 → 相邻边逐像素一致、零缝）；每块碰撞仍来自该块布局。程序化背景改用**全块共享调色板**（去掉 per-block 草色微调）→ 程序化大图也无块间色缝。
**验收：**
- WX-MAP-AC-013：①`renderCombinedLayoutBackground(layouts2x2)` 输出尺寸 = 2×块宽 × 2×块高，且左右/上下相邻块在公共边**逐像素连续**（边界两侧像素差 < 阈值）；②`sliceCombined(img, 2, 2)` 切回 4 块、每块尺寸 = 原块尺寸、拼回与原图逐字节一致；③有机布局仍满足 WX-MAP-AC-011（344×192、阻挡比 ∈ [10%,70%]、缝路 portal 连通、最大连通块≥80%）且同输入逐字节复现；④河/林/村非纯几何（存在非轴对齐边：抽样边界格的法向不全为水平/垂直）。
**测试映射：** WX-MAP-TEST-013
**证据要求：** 组合背景连续性 + 切片往返 + 有机不变量单测；真实整图切块 2×2 样例（env 门控）。

---

## 变更记录
- 2026-06-27：新增 Phase 5（`WX-GEN-REQ-001~004`）+ Phase 6（`WX-MAP-REQ-008~010`，含 `WX-GEN-AC-009`）。
  Phase 5 把既有"真实地图出图工具层"正式化为 设计层(DeepSeek)→出图(Seedream)→视觉审查重出(Gemini,≤3,可降级)→缩放贴合 的可复用、env 门控、可降级管线；
  Phase 6 在其上以 FrameRonin 式邻块条件生成拼无缝 2×2 大世界（确定性拼装进 CI、真实接缝条件生成 env 门控），穿行零改动复用 Phase 2。
  对应 `tasks/phase-5.yaml`、`tasks/phase-6.yaml`、ADR-0006。
- 2026-06-27（v2）：实跑反馈 → 新增 `WX-MAP-REQ-011`（布局优先大地图 344×192 + 同源碰撞）、`WX-GEN-REQ-005`（协调多块提示词：画风圣经+边缘契约）、
  `WX-GEN-REQ-006`（颜色启发式碰撞精修）、`WX-MAP-REQ-012`（Ark 图生图接通+FrameRonin 真无缝，env 门控）。
  布局当唯一真值 → 同源导出碰撞+程序化背景（所见即所走）→ 协调指令照画 → 大尺寸出图贴皮；Ark 图生图不支持时降级为协调提示词。
  对应 `tasks/phase-6.yaml` 追加 TASK-P6-004~007、ADR-0006 v2 决策、追踪矩阵更新。
- 2026-06-27（v3）：实跑可见两类"缝"→ 新增 `WX-MAP-REQ-013`（整图切块无缝 + 有机布局形状）。块内硬直边改有机形状（弯河/不规则林/散布村/缓弯路 + 共享调色板）；
  块间接缝改"四块拼一整张 → 一次 img2img → 等分切回"（同图切片逐像素连续、零缝，每块碰撞仍来自布局）。对应 `tasks/phase-6.yaml` 追加 TASK-P6-008。
