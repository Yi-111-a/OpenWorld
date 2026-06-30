# 012 — 九宫格：富集内容 + 切顶内饰 + 像素风 + FrameRonin 无缝 + 可玩 bundle

把 spec/011 的「结构优先九宫格」升级为**内容丰富、像素风、可见内饰、无缝、可直接进 WorldX 游玩**的完整管线。
Blueprint 仍是唯一权威真值；图片只是皮。LLM/图像模型绝不直接改碰撞/区域/传送口/连接（`WX-SEC-REQ-001`）。
决策见 ADR-0012；设计见 GRID_WORLD.md「富集像素管线」。

**总红线：** LLM/图像不写权威状态；真实出图 env 门控、不进 CI、可降级、不泄漏 key；确定性主线逐字节复现；不破坏既有（旧 `buildGridLayout` 不带 `rich` 逐字节不变，原版 step1–6 不回归）。

---

### WX-GEN-REQ-009 富集内容 schema + 预算 + 确定性补全
**状态：** approved
**描述：** `grid-rich.mjs` 提供向后兼容的富集 tile schema（buildings{sizeClass,interiorVisible,interiorPreset,entranceFacing,requiredFurniture}/stalls/landmarks/propGroups/interactionAnchors/contentBudget；connects 数组或 `{dir:{type,widthCells}}` 对象）。`CONTENT_BUDGETS_V2` 覆盖 12 功能 kind；`KIND_ALIAS` 映射旧 8 kind。`normalizeTileContent` 缺失结构按预算确定性补齐（built-up 保底 ≥1 large + ≥1 可见内饰）；`completeMissingContentDeterministically` 让空/偷懒设计也产满图。
**验收 WX-GEN-AC-009：** ①CONTENT_BUDGETS_V2 含 12 kind、KIND_ALIAS 覆盖全部 8 旧 kind；②旧数组 connects 与富对象 connects 都规范化；③空设计经补全后每格 `validateContentBudget` ok；④built-up kind 必有 large + 可见内饰；⑤同 design+seed → `buildGridLayout(rich)` 逐字节一致。
**测试映射：** WX-GEN-TEST-009（`test/grid-world-content.test.ts`）

### WX-GEN-REQ-010 确定性富集布局 + 切顶内饰 + 可玩性评分
**状态：** approved
**描述：** `buildTileContentLayout`（14 步：传送走廊→地标→大/小建筑→朝路开门+门前留空→`placeInterior` 切顶家具→摊位(不堵主路)→道具→装饰→互动锚点；有界回退链不死循环）。建筑硬下限 12×10（large 20–26 宽）；新 tile 11–20 家具/地标/锚点；`INTERIOR_PRESETS`×12（blacksmith=炉+砧+架、民居=床+桌…）。`scoreTilePlayability`/`scoreWorldPlayability` 量化 + 硬门（EMPTY_GRASS/BUILDING_TOO_SMALL/COMMERCIAL_NO_STALLS/WORKSHOP_NO_EQUIPMENT/RESIDENTIAL_NO_LIFE/UNREACHABLE_*）。`buildGridLayout` rich 路接入，旧路逐字节不变。
**验收 WX-GEN-AC-010：** ①`buildTileContentLayout` 同输入逐字节一致；②设计中建筑全部进入布局；③每建筑 ≥12×10、built-up ≥1 large；④可见内饰建筑含 preset 必备家具（blacksmith 含炉+砧）；⑤摊位不落主路带；⑥入口/互动/传送口全可达（reachable=1）；⑦评分硬门拦截空地/无设备/无生活物件；⑧回退 `fallbacksApplied ≤ 4`。
**测试映射：** WX-GEN-TEST-010（`test/grid-world-layout.test.ts`）

### WX-MAP-REQ-015 FrameRonin 共享无缝核 + 重叠模板 + 受保护像素恢复
**状态：** approved
**描述：** `seam-core.mjs`（纯几何/掩码，无 sharp，进 CI）：`gridSeamGenerationOrder(n)` 中心向外 BFS（角块含两邻）、`overlapBand` 几何、`restoreProtectedRaw` 逐字节恢复、`featherBandMask`（羽化只缩 mask、不软化道路/portal、复制仍硬二值）、`resolveOverlapFraction`(10–25%，默认 15%)。`overlap-template.mjs`（sharp 依赖注入）：`buildOverlapTemplate`（透明画布 + 二值保护 mask）、`restoreProtectedPixels`。2×2 旧 `seam-conditioning.mjs` 零改动。
**验收 WX-MAP-AC-015：** ①`gridSeamGenerationOrder(3)` 精确中心→边→角顺序、每角块含两已生成邻；②`overlapBand` 四向坐标精确；③受保护像素恢复后与重叠模板逐字节一致、尺寸不变、alpha 不损坏；④羽化不越道路/portal 硬边；⑤纯模块无 sharp/无 API 进 CI；⑥2×2 路与 `test/seam-conditioning.test.ts`/`test/quad-*` 零回归。
**测试映射：** WX-MAP-TEST-015（`test/overlap-template.test.ts` + `test/protected-pixels.test.ts`）

### WX-GEN-REQ-011 像素 Style Bible + 像素出皮提示词 + 一体化 CLI（真实出图 env 门控）
**状态：** approved
**描述：** `grid-style.mjs`（`PIXEL_STYLE_BIBLE` 默认、`painterly` 可选、`SKIN_LEGEND` 含家具/地标、`pixelStylePhrase`）；`prompts/grid-world-skin.md` 像素切顶内饰提示词；`grid-world-skin.mjs`（富集草图逐块 img2img）+ `grid-world-seamless-skin.mjs`（BFS+重叠模板+像素恢复，env 门控）。CLI `grid-world-pipeline.mjs`（`npm run map:grid-world`）：design→layout→sketch(visual+semantic+layout.json)→可玩 bundle →(可选 `--real-image-gen`) skin；模式 `--design/--prompt/--design-only/--layout-only/--sketch-only/--bundle/--skin/--seamless/--real-image-gen`。
**验收 WX-GEN-AC-011：** ①`resolveStyle` 默认 pixel（正俯视/正交/切顶内饰/角色不烘焙），env 切 painterly；②`pixelStylePhrase` 含「正俯视/切顶/无人物/无文字/禁等距」硬约束；③`SKIN_LEGEND` 覆盖床/柜台/炉/砧/货架/地标；④CLI 离线产 design/layout/sketch/可玩 bundle；⑤真实出图仅 `--real-image-gen`+`IMAGE_GEN_*` 触发，缺 key 跳过不抛、用确定性草图降级、不泄漏 key。**（真实像素出图为 env 门控手动证据，不进 CI。）**
**测试映射：** WX-GEN-TEST-011（`test/grid-style.test.ts`；真实出图 env 门控不进 CI）

---

## 明确边界
- 真实像素出图（含 FrameRonin 无缝 3×3 条件生成）需 env + `--real-image-gen`，**不进 CI**；纯顺序/重叠几何/像素恢复/内容/布局/评分全部进 CI。
- VLM 视觉审核复用既有 `map-review.mjs`（Gemini，{pass,issues,promptAdjustments}，无 key 降级通过）；九宫格专用结构审核以 blueprint 为准、不让图片成为权威真值。
- 互动 anchor 仅作 bundle 元数据；NPC 由运行时系统生成，不烘焙进背景图。
