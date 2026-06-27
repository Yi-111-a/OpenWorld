# ADR-0006 — 精美真实地图管线（Phase 5）+ 无缝 2×2 大世界（Phase 6）

- 状态：Accepted
- 相关：Phase 5 / Phase 6；spec/006；ADR-0001/0002/0003/0004/0005。
- 触发：用户要求把"一句话→精美地图"正式做成可复用出图管线，并在其上做**无缝大世界（先 2×2）**；
  并拍板：(1) 无缝方式 = **FrameRonin 式"先生成一张，再据其条件生成相邻块，使道路在接缝处连续对齐"**（image-to-image / 以邻块为参考），
  (2) **加 Gemini 视觉审查重出循环**。

## 背景（现状）
- 工具层已就绪但未成管线：`generators/map/src/real-map-image.mjs`（`buildMapPrompt` 复用原版 `step1-map-generation.md` 17 条硬约束）、
  `models/gemini-flash-img.mjs`（火山 Seedream `/images/generations` + `resolveArkSize`）、`apply-real-map-backgrounds.mjs`（出图→`sharp` 缩放→覆盖 `06-background.png`）。
- 多图穿行（Phase 2）已完备：`maps[]` + `mapGraph` + `/api/travel` + 客户端边缘门/世界地图；`writeMultiMapWorld` 离线确定性合成 + `solvePortals`。
- 视觉模型客户端已就绪：`models/gemini-pro.mjs` 的 `geminiProVisionJSON`（看图返回 JSON）。
- 约束：Gemini key 仅有**对话 + 图理解**配额、**无图生成配额**（见 home memory `gemini-api-key.md`）→ 故 Gemini 只做"视觉审查"，出图走 Seedream。

## 决策

### Phase 5 — 出图管线（设计 → 出图 → 审查重出 → 贴合）
四段，每段 env 门控、可降级，核心编排为**纯函数 + 依赖注入**以便离线完整测试：
1. **设计层** `art-directive.mjs`：`buildArtDirective(world, map)` 把世界设定 + 该图功能浓缩成**一条 art 指令**（仅画风/构图/配色/氛围，无人物/剧情/文字）。
   在线走 DeepSeek（`ORCHESTRATOR_*`），无 key/失败 → **确定性模板指令**；输出经 `sanitizeDirective` 剔除违禁词。
2. **出图** 复用 `buildMapPrompt(directive)`（套原版 17 条硬约束）+ `generateImage`（Seedream）。env 门控、无 key 即跳过。
3. **视觉审查重出** `bakeWithReview({ genImage, reviewImage, maxAttempts=3 })`：出图→Gemini 审查 `{pass,issues,promptAdjustments}`→
   不过则**追加 `promptAdjustments` 重出**（≤3）→上限仍不过则**降级接受**；审查失败/无 key → **视为通过、降级、不抛、不泄漏**。
4. **贴合** `sharp` 缩放到地图世界尺寸覆盖 `06-background.png`；**碰撞仍来自 walkable grid**；保留 `*.procedural.png` 备份。

### Phase 6 — 无缝 2×2 大世界
1. **确定性拼装（进 CI）** `quad-world-runner.mjs`：`buildQuadMapDesign(quad)` 把四块排成 2×2、生成 `mapGraph`（东↔西、南↔北，双向 8 边），
   `writeQuadWorld` **复用 `writeMultiMapWorld`** 落地完整 bundle（每块 tmj/背景/walkable/regions + 角色 + `vendors.json`）。接缝主路 = 各块在接缝边凿开的可走缺口 + 全通的内部路网，`solvePortals` 落点在路上、BFS 连通。同输入逐字节复现。
2. **无缝条件生成（env 门控、不进 CI）** `seam-conditioning.mjs`：`generateSeamlessQuad({ genFirst, conditionNext, reviewSeam })` 严格按
   `(0,0)→(0,1)→(1,0)→(1,1)`；非首块以**已生成邻块朝向本块那条边的窄条**（`extractEdgeStrip`）为参考，经 Seedream `editImage` 条件生成；
   Gemini 审查额外校验"接缝对齐"，不过则重出（≤3）、降级。生成的接缝皮肤再经 Phase 5 贴合覆盖各块背景（gameplay 真值仍是确定性碰撞）。
3. **穿行零改动复用 Phase 2**：`writeQuadWorld` 产物即合法多图世界，服务端多图加载 + `/api/travel` + 客户端边缘门/世界地图直接可用。

## 备选（否决 / 推迟）
- **各块独立出图、不做条件生成**：接缝处道路/街区错位、不连续。否决（用户明确要 FrameRonin 式连续对齐）。
- **出一整张大图再切 N×N**（PHASES.md 里提过的另一思路）：切割后每块需反推碰撞才能"所见即所走"，且大图分辨率/显存受限；
  本期改走"邻块条件生成"——增量、每块独立可控、审查可针对单接缝。整图切割留作后续进阶。否决（本期）。
- **用 Gemini 出图**：key 无图生成配额。否决——Gemini 仅审查，Seedream 出图。
- **2×2 起步 vs 直接 3×3**：用户拍板先 2×2（4 块）降复杂度。3×3 留后续。
- **审查用程序化指标（无 VLM）**：达不到"贴合场景/接缝对齐"的语义判断。保留 Gemini 审查，但**离线降级为通过**以守 CI。

## 红线
- LLM/视觉模型**永不直接改权威状态**（`WX-SEC-REQ-001`）：art 指令/出图/审查/接缝条件只产美术皮肤；碰撞/可走/区域/门/落点来自确定性 grid + 世界图。
- 离线 `verify`（无 key 无外网）全绿：真实出图/审查/接缝条件生成 env 门控、可降级、不进 CI、不泄漏 key/原始响应；缺 key 自动回退程序化背景。
- 2×2 确定性拼装/碰撞/路网/portal 纯函数化，同输入逐字节复现，进 CI。
- 不破坏 Phase 0–4：单图世界与既有双图穿行行为不变；穿行复用 Phase 2 不改服务端/客户端穿行逻辑。
- `.env` 不入库；真实出图大图/世界写 `output/`（gitignored）。

## 后果
- 正面：任意生成世界可出"原版那样精美、构图贴合"的地图；2×2 无缝大世界相邻块道路连续、主路贯通、可一路走门穿行；离线全绿、真实路径可降级。
- 代价：真实出图随块数线性增长且更贵（故离线确定性进 CI、真实路径门控）；接缝对齐依赖审查质量（降级时可能放过轻微错位，属可接受的可降级折中）。
- 后续：N×N（3×3+）、整图切割反推精确碰撞、世界地图上的实时角色位置、接缝处跨块经济/事件联动。

---

## v2 决策（2026-06-27，实跑反馈后）

**触发（v1 实跑三问题）**：① 每块仅 100×64@tile16（≈真实地图 1/10 格），4 块仍嫌小；② 碰撞用合成网格、与 AI 画面无关 → 可穿河穿墙；③ 每块各问一次 LLM、各画各的 → 四种画风、接缝乱。
**用户拍板**：碰撞 = **A 布局优先 + B 颜色精修**；每块 **344×192@tile8（2752×1536）**；接缝 = **协调提示词 + 再接通 Ark 图生图条件生成**。

**核心思想：一份确定性「块布局」当唯一真值**（借鉴姊妹项目 openworld 的"结构=美术同源"）：
1. **布局优先（A，进 CI）** `quad-layout.mjs`：`solveBlockLayout` 大网格产 typed 布局（中心十字主路 + 各接缝边中点缝路 + 河带架桥 + 建筑 + 树）；`deriveCollision` 同源导出碰撞；`renderLayoutBackground` 由同一布局渲染程序化背景 → **所见即所走**，离线即得"又大又有碰撞"的可玩世界。portal 落缝路。
2. **协调提示词（解决③）** `coordinated-prompts.mjs`：**一次** DeepSeek 产 N 块共享**画风圣经** + 各自**边缘契约**的指令（邻块边的路/河描述对位）→ 逐块 text-to-image。统一画风、接缝自然延续。离线确定性回退。
3. **颜色精修（B）** `refineCollisionByColor`：对返回图按主色补判水/建筑为阻挡，**只增不减**、保护缝路/portal 可走。纯函数、离线可测、可降级。
4. **Ark 图生图（真无缝，env 门控）** `editImage` 加 Ark 分支 + 运行时能力探测：成功则 FrameRonin 邻块条件生成；失败/不支持 → **降级为协调提示词 text-to-image**，不抛、不卡。

**为何 A 优先而非纯 B（看图反推）**：B（VLM/启发式从自由图反推碰撞）像素级忠实，但**自由生成两块边缘不会自对齐**，且需视觉模型（我们的 Gemini 在 Interactions 端点、未接）。A 让我们**先定布局**→碰撞与接缝坐标都由它确定性导出（必对齐、离线、Ark 即可用）→ 再让 AI 照画；残差（AI 未必像素级遵从布局）用 B 颜色精修兜补。综合最稳。

**新红线**：布局=碰撞=背景同源、同输入逐字节复现进 CI；协调提示词离线确定性回退；颜色精修只增阻挡且保护缝路连通；Ark 图生图 env 门控、能力探测、可降级、不进 CI、不泄漏 key；不破坏 v1 与 Phase 0–4。
**对应**：`WX-MAP-REQ-011`/`WX-GEN-REQ-005`/`WX-GEN-REQ-006`/`WX-MAP-REQ-012`、`tasks/phase-6.yaml` TASK-P6-004~007。
