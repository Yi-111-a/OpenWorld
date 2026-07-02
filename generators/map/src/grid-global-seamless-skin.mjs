// generators/map/src/grid-global-seamless-skin.mjs
// 【全局 Blueprint 的 FrameRonin 式无缝上皮】（env 门控、不进 CI、可降级、不泄漏 key）。
//   node generators/map/src/grid-global-seamless-skin.mjs <design.json> <imgDir> [--pilot]
//
// 四层输入、明确优先级（高→低）：
//   1. 重叠模板中的非透明像素 —— 已完成邻块的真实像素，不可修改（seam-core/overlap-template，未改）。
//   2. 干净语义控制图切片 —— 道路/水体/建筑/入口的大致空间范围（grid-semantic-control.mjs，结构权威）。
//   3. 全局美术预览切片（若存在）—— 构图/内容密度/环境关系（grid-global-art-preview.mjs 产出，可选）。
//   4. 画风样板 —— 色板/像素尺度/材质渲染方式（既有，未改生成方式）。
// 明确红线：不得把语义控制图的纯色/锯齿/占位形状当成最终画风照搬。
//
// 与旧版（把~20色调试 PALETTE 直接喂给 AI）的关键区别：调试草图（grid-world.mjs 的 PALETTE）
// 只用于开发者本地调试，永不再喂给 AI；AI 的空间参照改用本文件新引入的「干净语义控制图」。
//
// 生成后处理顺序（严格如下，不可颠倒）：
//   AI 原始出图 → normalizePixelGrid（统一像素颗粒）
//   → restoreProtectedPixels（**最后一步**，用已完成邻块的真实像素逐字节覆盖重叠带——
//     若在此之后再做 normalize 这类会重采样的操作，会把刚恢复的"保证正确"像素
//     再次模糊/偏色，白白破坏接缝保证；因此该步必须在 restore 之前）。
// 不做跨块调色板吸附（snapToPalette）：实测 48 色强制吸附会把部分草地绿等主色挤压成灰/橙等失真色，
// 颜色保真度优先于"跨块绝对一致"，跨块色差改由更清晰克制的画风描述 + 统一参考图保证。
//
// 接缝纯逻辑(顺序/重叠几何/像素恢复)由 seam-core / overlap-template 提供，本文件**不改它们**，
// 已被 test/overlap-template.test.ts + test/protected-pixels.test.ts 覆盖；本文件是真实出图编排，env 门控、可降级，不进 CI。
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, "../../../.env") });
const { readFileSync, existsSync } = await import("fs");
const sharp = (await import("sharp")).default;
const { generateImage } = await import("./models/gemini-flash-img.mjs");
const { buildGlobalWorldBlueprint } = await import("./grid-global-blueprint.mjs");
const { renderSemanticControlPng, renderBridgeMaskPng, SEMANTIC_CONTROL_LEGEND } = await import("./grid-semantic-control.mjs");
const { sliceWithContext } = await import("./tile-context-slicer.mjs");
const { computeGroundDetailDensity } = await import("./ground-detail-density.mjs");
const { normalizePixelGrid, recommendLogicalPx } = await import("./pixel-normalizer.mjs");
const { reviewVisualQuality } = await import("./visual-quality-review.mjs");
const { resolveStyle, pixelStylePhrase } = await import("./grid-style.mjs");
const { gridSeamGenerationOrder, tileRect, resolveOverlapFraction } = await import("./seam-core.mjs");
const { buildOverlapTemplate, restoreProtectedPixels } = await import("./overlap-template.mjs");
const { loadPromptBlocks, getBlock } = await import("../prompts/load-prompts.mjs");

// —— WX-GEN-REQ-016：出图硬约束提示词外部化到 prompts/prompts.json ——
// 模块加载时同步读该 JSON（失败 → null，getBlock 自动回退到下方内置常量 fallback，不抛、不降级出图能力）。
// 拼装逻辑（board 模板的占位替换、STRUCT 数组的 head/桥/tail join 顺序）不变，只是块来源从内联改为外部文件。
const PROMPT_BLOCKS = loadPromptBlocks();
// 内置常量（fallback）：与 prompts.json 中对应块逐字符一致。board 模板以 {{renderMode}}/{{stylePhrase}} 占位。
const BOARD_PROMPT_TEMPLATE_FALLBACK = `{{renderMode}} 像素材质参考表，正俯视平铺：草地/水/石板路/墙/室内地板/屋顶/柜台/床/炉/砧/货架/桌/摊位/木箱/花圃/地标石，统一像素尺寸与描边。另在一角画"尺寸校准小样"：一个正俯视像素玩家角色紧挨一扇门和一张床并排，门约一个角色宽、床约角色1.5~2倍占地，仅供尺寸参考、不代表地图中出现人物。{{stylePhrase}} 除校准小样外仅材质小样，无场景无文字。`;
const STRUCT_HEAD_FALLBACK = `【最高优先级、不可违反】视角必须是完全垂直的正上方俯视（90度俯角、正交投影），如同从飞机正下方拍摄地面；——不是等距（isometric）、不是45度、不是2.5D、不是任何带透视消失点的斜视角；所有建筑、道路、水体、；树木都只能呈现"从正上方看到的平面轮廓"，不能有任何一面墙、一个屋顶斜面以立体透视方式向画面内侧倾斜；显现，也不能让墙体/建筑呈现旋转45度的菱形轮廓——建筑外框必须与本块画面边缘保持横平竖直；【最高优先级、不可违反】本块建筑必须完全去除屋顶、俯视直接看到室内地板/墙体/家具——不是"史黛露谷式；农场游戏"那种外观有完整屋顶、进入后才看到内部的画法；即便②全局预览参考图里的建筑显示了屋顶，也必须；忽略该细节，本块的建筑一律画成完全切顶的剖视图，没有例外；【最高优先级、不可违反】"庵/观/寺/庙"等宗教建筑最容易被画成带有歇山顶/硬山顶等传统坡屋顶（这是此类；建筑最典型的外观特征）——本项目明确要求即使是这类建筑，也必须去除该典型坡屋顶，从正上方看只能看到；室内地面、供桌/蒲团/佛龛等陈设与墙体轮廓，绝不能画出任何屋脊、瓦片、坡面等屋顶结构，没有例外；【最高优先级、不可违反】本世界所有建筑（含"庵/观/寺/庙"等宗教场所）一律为中国清代古典园林建筑风格；——朱漆或原木廊柱、雕花木窗棂、白墙灰砖或美人靠回廊，与②全局预览参考图里已经出现的红墙院落风格一致；；绝不允许出现日式神社/寺院元素——不得画鸟居、朱红牌坊式独立门柱、石灯笼（石灯笼式摆件一律替换为香炉；或盆景假山石）、白色砂石庭院、注连绳；"temple/庵"在本世界中是中式佛堂/庵堂，不是日式神社，务必参考；②全局预览图中其他建筑的中式配色与结构，而非"temple"一词本身常见的联想画法；【最高优先级、不可违反】语义控制图中红色 buildingWall/米色 buildingFloor 像素出现在哪里、形状多大，；本块建筑就必须画在完全相同的位置与范围——控制图里是建筑的地方才能画建筑，控制图里没有建筑（只有；草地/花田/道路/水体等地表色）的地方绝对不能凭空画出建筑、院墙或房间；即使本块的身份文字描述提到；"庵/院/斋"等建筑类名称，也只代表这一整片区域的主题氛围，不代表本块画面中央一定要有一栋建筑——；如果控制图在本块内完全没有 buildingWall/buildingFloor 像素，就只画开阔的地表环境（道路、花园、水岸、；假山、树木等），把建筑感受体现在环境道具的精致程度上即可，不得强行画出建筑外墙将画面填满；【最高优先级、不可违反】若本块确实有建筑：控制图中白色 entrance 缺口是墙体上唯一的开口位置——该处；外墙必须明显中断、露出一段与内部地板同材质的通道，从室外能一眼看到该缺口通向室内，不得画成完整无；缺口的封闭四面墙（那样会让建筑看起来无法进入）；严格保持语义控制图中道路/水体/建筑/入口的位置、形状与大小（结构为权威）；本块内的家具/摊位/树木/地标细节可自由发挥、不必逐一对应控制图；地表材质要求：草地/泥地/花圃/石板路等大面积地表必须画出像素材质纹理——成簇色块+2~4阶明暗（如经典像素农场游戏的草丛画法：一撮一撮有边界的深浅草丛），绝非逐像素随机噪点/椒盐噪点/电视雪花式抖动`;
const STRUCT_BRIDGE_WITH_FALLBACK = `【最高优先级、不可违反】桥就是"道路跨越水面的那一段路本身"，不是水边的装饰物。②桥梁 mask 里的白色区域；精确定义了桥跨的位置、朝向与长度：在该白色范围内，普通土路/石板路面必须【中止】，改画成一座桥面；；桥面要横跨整条蓝色水体、把两岸的道路连成一条不断的通路（road→桥→road 连续可走）；严禁的错误画法：① 让黄色土路/石板路继续原样铺过河面（路不能直接压在水上）；② 在河面旁边另画一座与；道路脱节的孤桥；③ 把桥画成河岸边的装饰、断桥、或没搭到对岸的半截桥——桥必须真正落在水上、两端都接岸；桥的画法要一眼认出是桥：桥面由一排排与水流方向垂直的木板拼接（枕木/栈道感，木板边界清晰可数），两侧；各有一道连续矮栏杆，桥身笔直、前后等宽、与两端路面齐平衔接；不得画成散落原木、独木舟/小船、悬空断桩；【重要】桥两端与水面交界处、以及桥身之外的水面，必须是干净的纯水面（水波高光即可），绝不能出现任何；深色/黑色团块（船、木筏、石墩、阴影团块等不明物体）；若需桥墩，须是与桥面同色系、紧贴桥身垂直入水的方正木/石墩`;
const STRUCT_BRIDGE_WITHOUT_FALLBACK = `本块不含桥（②无桥梁 mask）：控制图中若有蓝色水体，任何道路都不得直接压过水面；本块内不要凭空画出任何桥`;
const STRUCT_TAIL_FALLBACK = `门洞画法：门洞处（控制图中的白色 entrance 缺口）只画出与之位置一致的可通行地面（与两侧墙体自然衔接、露出内部地板即可），绝不额外画出实体门扇/门框/门把手等门物件造型，避免视觉上显得被堵住；以一个玩家角色为基本单位：门洞宽度约一个角色宽、家具按够一人用绘制(角色1~2倍占地、不占满房间)、房间紧凑可走留活动空地；建筑为醒目实用、装饰讲究的有人居住房屋、切顶露内饰，绝非空旷巨型展示盒或潦草简陋的色块盒子；整体配色偏暖饱和；环境道具（篱笆、花箱、灯笼、路牌等）更热闹丰富但须有组织地沿路径/建筑周边规律摆放，不是稀疏点缀也不是杂乱堆砌；【重要】篱笆/栏杆/围栏等条状装饰物只能沿道路两侧边缘平行摆放（作为路缘装饰），绝不能横跨在道路/桥面；正中央或任何位置挡住通行——控制图中标记为 road/bridge 的整条路径宽度范围内必须完全空出、不放置任何；会显得"挡路"的条状/栏杆状物体，让人一眼能看出这条路从头到尾都能顺畅走过去；画面清晰度要求（严格执行）：整体画面必须干净利落、一眼能分清"这是草地/这是路/这是墙/这是花圃"——地表；大面积区域（草地、灌木、花圃、水面）只用 2~3 阶明暗色块表现质感，色块要够大、边界清楚，绝不能用大量；细碎的小色点/小色块铺满整片区域（那样即使不是随机噪点，视觉上也会显得密密麻麻、刺眼杂乱、不够清晰）；；花圃/灌木等装饰性植被同理——用少数几丛边界清晰的团状色块表现，而不是撒满整块区域的密集小碎点；；所有轮廓（建筑、家具、桥梁、道路边缘）用统一粗细的清晰深色描边，让每个物体都轮廓分明、一眼可辨；；重点细节（建筑门窗、家具、桥梁栏杆）可以精致复杂，但地表大面积纹理必须简洁、克制、易读；严禁出现任何人形/动物轮廓——包括建筑内部、窗边、家具旁——一律不得暗示或画出人物剪影（角色由客户端运行时单独渲染，绝不烘焙进背景）；严禁出现风格突兀的棋盘状/网格状色块拼接、色彩断层或局部与整体画风不一致的区域——整图风格必须统一连贯`;
// 从 prompts.json 取出各块（失败自动回退到上方 fallback）。
const BOARD_PROMPT_TEMPLATE = getBlock(PROMPT_BLOCKS, "seamless-skin.style-board", BOARD_PROMPT_TEMPLATE_FALLBACK);
const STRUCT_HEAD = getBlock(PROMPT_BLOCKS, "seamless-skin.struct.head", STRUCT_HEAD_FALLBACK);
const STRUCT_BRIDGE_WITH = getBlock(PROMPT_BLOCKS, "seamless-skin.struct.bridge-with", STRUCT_BRIDGE_WITH_FALLBACK);
const STRUCT_BRIDGE_WITHOUT = getBlock(PROMPT_BLOCKS, "seamless-skin.struct.bridge-without", STRUCT_BRIDGE_WITHOUT_FALLBACK);
const STRUCT_TAIL = getBlock(PROMPT_BLOCKS, "seamless-skin.struct.tail", STRUCT_TAIL_FALLBACK);

const MODEL = process.env.IMAGE_GEN_MODEL;
const BASE = (process.env.IMAGE_GEN_BASE_URL || "").replace(/\/+$/, "");
const KEY = process.env.IMAGE_GEN_API_KEY || "";
const OUTPX = Number(process.env.GRID_WORLD_TILE_PX || 2048); // 每块出图边长（Seedream 要求 ≥1920²；默认 2048²）
const TARGET_CELL_PX = Number(process.env.GRID_WORLD_LOGICAL_CELL_PX || 8); // 像素归一化的"逻辑格"边长目标

const CLI_ARGS = process.argv.slice(4);
const PILOT = CLI_ARGS.includes("--pilot"); // 只出「画风样板 + 1 块」即停，供人工验收后再决定是否出全部。
// 可选：--pilot-index=N 指定 PILOT 模式下渲染 BFS 生成顺序里的第几块（默认 0，即固定种子块）——
// 用于人工验收时选一块「控制图里确实有建筑」的块（种子块常常落在道路/花园交汇处、没有建筑）。
const pilotIndexArg = CLI_ARGS.find((a) => a.startsWith("--pilot-index="));
const PILOT_INDEX = pilotIndexArg ? Number(pilotIndexArg.slice("--pilot-index=".length)) : 0;

const design = JSON.parse(readFileSync(process.argv[2], "utf8"));
const OUT = process.argv[3];
const CELLPX = 8; // 语义控制图/预览图的世界画布缩放（1 世界格 = CELLPX px），供切片对齐用。

// —— 与 grid-world-pipeline.mjs 的 --global-layout 分支【逐字对齐】地派生 gdesign ——
const gdesign = {
  worldName: design.worldName,
  originalPrompt: design.originalPrompt || design.paletteHint || design.worldName,
  paletteHint: design.paletteHint || "",
  contentLanguage: design.contentLanguage || "zh",
  seed: design.seed,
  kinds: Array.isArray(design.cells) && design.cells.length
    ? [...new Set(design.cells.map((c) => c.kind).filter(Boolean))]
    : design.kinds,
  areas: design.areas, themes: design.themes,
};
const bp = buildGlobalWorldBlueprint(gdesign, { n: 3, blk: 64, seed: design.seed, mansion: design.mansion, gardenFill: design.gardenFill });
const density = computeGroundDetailDensity(bp);

const big = bp.gridW, W = big * CELLPX, blockPx = bp.blk * CELLPX;
const STYLE = resolveStyle();
const stylePhrase = pixelStylePhrase(design.paletteHint);
const frac = resolveOverlapFraction(undefined);

// —— 优先级②：干净语义控制图（结构权威，取代旧的 ~20 色调试 PALETTE 直喂）。——
const controlBuf = await renderSemanticControlPng(bp, { deps: { sharp } });
const controlCanvas = await sharp(controlBuf).resize(W, W, { kernel: "nearest" }).png().toBuffer();

// —— 优先级③：桥 mask（结构权威之二）——白=桥跨精确位置、蓝=水、黑=其余。让模型明确「路跨水处的
// 那一段就是桥本身」（而不是路边装饰/断桥/黄路继续穿水）。与控制图同为结构层，故同样不带边距（marginFraction:0）。——
const bridgeMaskBuf = await renderBridgeMaskPng(bp, { deps: { sharp } });
const bridgeMaskCanvas = await sharp(bridgeMaskBuf).resize(W, W, { kernel: "nearest" }).png().toBuffer();

// —— 优先级③：全局美术预览切片（可选——若 grid-global-art-preview.mjs 尚未跑过/被 --skip，则跳过，
//    仅退化为「无预览」的三层输入组合，仍可玩、仍出图，只是构图参考少一层）。——
const previewPath = join(OUT, "global-art-preview.png");
const hasPreview = existsSync(previewPath);
const previewCanvas = hasPreview
  ? await sharp(readFileSync(previewPath)).resize(W, W, { fit: "fill" }).png().toBuffer()
  : null;
console.log(hasPreview
  ? `[seamless-global] 已找到全局美术预览 -> 作为构图/密度参考一并使用`
  : `[seamless-global] 未找到全局美术预览（${previewPath}），本次仅用语义控制图+画风样板（可先跑 grid-global-art-preview.mjs 补上）`);

// 一次性切好全部 n×n 块（避免每块循环内重复切整图）：语义控制图不带边距（重叠模板要求精确对位），
// 全局预览带 15% 边距（仅构图参考，不参与重叠几何）。
const sliceOpts = { imageWidth: W, imageHeight: W, n: bp.n, blk: bp.blk, cellPx: CELLPX, deps: { sharp } };
const controlSlices = await sliceWithContext(controlCanvas, { ...sliceOpts, marginFraction: 0 });
const controlSliceByKey = new Map(controlSlices.map((s) => [`${s.row},${s.col}`, s.buffer]));
const bridgeMaskSlices = await sliceWithContext(bridgeMaskCanvas, { ...sliceOpts, marginFraction: 0 });
const bridgeMaskSliceByKey = new Map(bridgeMaskSlices.map((s) => [`${s.row},${s.col}`, s.buffer]));
const previewSlices = previewCanvas ? await sliceWithContext(previewCanvas, { ...sliceOpts, marginFraction: 0.15 }) : null;
const previewSliceByKey = previewSlices ? new Map(previewSlices.map((s) => [`${s.row},${s.col}`, s.buffer])) : null;
// 每块是否真的含桥：桥 mask 切片里是否存在白色像素（决定是否把桥 mask 塞进该块的参考图 + 是否加桥提示词）。
// 无桥的块不喂桥 mask（纯黑图无信息、徒增 token），也不加桥相关约束，避免模型在无水块凭空造桥。
async function sliceHasBridge(maskPng) {
  const { data, info } = await sharp(maskPng).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const ch = info.channels;
  for (let i = 0; i < data.length; i += ch) {
    if (data[i] > 200 && data[i + 1] > 200 && data[i + 2] > 200) return true; // 命中近白（桥）
  }
  return false;
}

async function arkMultiRef(prompt, images) {
  const body = { model: MODEL, prompt, image: images.map((b) => `data:image/png;base64,${Buffer.from(b).toString("base64")}`), size: `${OUTPX}x${OUTPX}`, response_format: "b64_json", watermark: false, n: 1 };
  const res = await fetch(`${BASE}/images/generations`, { method: "POST", headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 160)}`);
  const data = await res.json();
  const item = Array.isArray(data?.data) ? data.data[0] : null;
  if (item?.b64_json) return Buffer.from(item.b64_json, "base64");
  if (item?.url) { const r = await fetch(item.url); return Buffer.from(await r.arrayBuffer()); }
  throw new Error("no image in multiref response");
}

// —— 优先级④：画风样板（色板/像素尺度/材质渲染方式）——生成方式不变。——
console.log(`[seamless-global] 像素画风样板…（${STYLE.id}，overlap ${(frac * 100) | 0}%，世界 ${big}×${big}）${PILOT ? " [PILOT：只出样板+1块]" : ""}`);
const boardPrompt = BOARD_PROMPT_TEMPLATE.replace("{{renderMode}}", STYLE.renderMode).replace("{{stylePhrase}}", stylePhrase);
const board = await generateImage(boardPrompt, { aspectRatio: "1:1", logStep: "seamless-global-board" });
await sharp(board).png().toFile(`${OUT}/style-board.png`);
const boardReview = await reviewVisualQuality(board, { roadColorHint: SEMANTIC_CONTROL_LEGEND.road });
console.log(`[seamless-global] 画风样板已存 -> ${OUT}/style-board.png（groundNoiseScore=${boardReview.groundNoiseScore.toFixed(3)}，${boardReview.groundNoiseScore < 0.15 ? "看起来是真实材质，非噪点" : "⚠ 疑似噪点纹理"}）`);

// 不再做跨块调色板吸附（snapToPalette）：实测无论从画风样板还是从全局预览取样，48 色的强制吸附都会把
// 部分草地绿硬挤压成灰/橙等失真色（尤其画风样板大面积中性灰背景挤占 top-K 名额时最明显）——颜色保真度
// 比"跨块颜色绝对一致"更重要，跨块色差改由更清晰、克制的画风描述 + 统一的画风样板/全局预览参考来保证。
const logicalPx = recommendLogicalPx(OUTPX, TARGET_CELL_PX);
console.log(`[seamless-global] 像素归一化 logicalPx=${logicalPx}（每格约 ${TARGET_CELL_PX}px，不做调色板吸附）`);

const dims = { tileW: OUTPX, tileH: OUTPX };
const generated = new Map(); // id -> 出图 Buffer（已完整后处理：归一化+吸色板+恢复保护像素）
const fullOrder = gridSeamGenerationOrder(bp.n);
const order = PILOT ? [fullOrder[PILOT_INDEX]] : fullOrder;
let okCount = 0, fallbackCount = 0;

for (const block of order) {
  const tile = bp.tiles?.[block.row]?.[block.col];
  // 语义控制图切片（不带边距——精确对应本 tile，供重叠模板合成，与旧逻辑的"结构草图"角色一致）。
  const controlCrop = controlSliceByKey.get(`${block.row},${block.col}`);
  const controlCropUp = await sharp(controlCrop).resize(OUTPX, OUTPX, { kernel: "nearest" }).png().toBuffer();

  // 全局预览切片（带 15% 边距——仅作构图/密度参考，不参与重叠几何，避免破坏 overlap-template 的精确对位假设）。
  const previewCrop = previewSliceByKey ? previewSliceByKey.get(`${block.row},${block.col}`) : null;
  const previewCropUp = previewCrop ? await sharp(previewCrop).resize(OUTPX, OUTPX, { fit: "fill" }).png().toBuffer() : null;

  // 桥 mask 切片（不带边距，与控制图精确对位）。仅当本块确实含桥时才作为参考图 + 触发桥提示词。
  const bridgeMaskCrop = bridgeMaskSliceByKey.get(`${block.row},${block.col}`);
  const tileHasBridge = bridgeMaskCrop ? await sliceHasBridge(bridgeMaskCrop) : false;
  const bridgeMaskCropUp = tileHasBridge
    ? await sharp(bridgeMaskCrop).resize(OUTPX, OUTPX, { kernel: "nearest" }).png().toBuffer()
    : null;

  const neighbors = [];
  for (const nb of block.neighbors) {
    const nbImg = generated.get(nb.id);
    if (!nbImg) continue;
    neighbors.push({ dir: nb.dir, neighborEdgeSide: nb.neighborEdgeSide, image: nbImg, rect: { width: OUTPX, height: OUTPX } });
  }

  const densityDesc = density.describeTile(block.row, block.col);
  const cellDesc = `本块是「${(tile && tile.area) || ""}」（${(tile && tile.kind) || "野地"}）——连续大世界的一部分，需与相邻地块自然延续；室内陈设/色彩基调/摆件须体现「${(tile && tile.area) || ""}」（${(tile && tile.kind) || "野地"}）这一具体身份的独特氛围，不要用千篇一律的通用客厅家具敷衍。${densityDesc}`;

  const PRIORITY = [
    `参考图按优先级排列：①语义控制图${neighbors.length ? "(其边缘已叠加相邻地图的真实像素，必须从该边缘像素【无缝延续】、不得在边界留白)" : ""}——它定义道路/水体/建筑/入口的大致空间范围，是结构权威`,
    bridgeMaskCropUp ? `②桥梁 mask——纯黑底上：白色=桥跨的精确位置与形状、蓝色=水体。白色区域就是"道路跨越水面的那一段"，你必须在该处把路面替换成一座横跨水面的桥、并让桥两端与陆地道路相接；这是结构权威，不是装饰参考` : null,
    hasPreview ? `③全局美术预览裁剪——它定义本区域的构图、内容密度与环境关系，供参考画法与氛围（不是坐标权威）` : null,
    `④画风样板——它定义色板/像素尺度/材质渲染方式`,
    `不得把语义控制图中的纯色色块/锯齿边缘/占位形状当成最终画风照搬`,
  ].filter(Boolean).join("；");

  // WX-GEN-REQ-016：STRUCT 硬约束块外部化到 prompts.json（head / 桥变体 / tail）。
  // 拼装顺序与分隔符（"；" join）与外部化前逐字符一致：head → (含桥?bridge-with:bridge-without) → tail。
  const STRUCT = [
    STRUCT_HEAD,
    bridgeMaskCropUp ? STRUCT_BRIDGE_WITH : STRUCT_BRIDGE_WITHOUT,
    STRUCT_TAIL,
  ].join("；");

  let out;
  try {
    let overlap = null, condCrop = controlCropUp;
    if (neighbors.length) {
      const { templateBuf, maskBuf } = await buildOverlapTemplate({ targetRect: tileRect(block.row, block.col, dims), neighbors, overlapFraction: frac, deps: { sharp } });
      overlap = { templateBuf, maskBuf };
      // 关键：把邻块重叠像素【不透明合成到语义控制图切片上】作条件图（Seedream 把透明模板当作留白→出白块）。
      condCrop = await sharp(controlCropUp).composite([{ input: templateBuf }]).png().toBuffer();
    }
    const refs = [condCrop, ...(bridgeMaskCropUp ? [bridgeMaskCropUp] : []), ...(previewCropUp ? [previewCropUp] : []), board];
    const prompt = `${PRIORITY}。${STRUCT}。整图必须铺满本块、不得留白。${stylePhrase} ${cellDesc}`;
    const genRaw = await arkMultiRef(prompt, refs);
    // 对齐目标尺寸（Seedream 可能返回不同分辨率）→ 保证重叠模板/mask 与生成图逐像素对位。
    let gen = await sharp(genRaw).resize(OUTPX, OUTPX, { fit: "fill" }).png().toBuffer();
    // 后处理（必须在 restoreProtectedPixels 之前）：统一像素颗粒。
    gen = await normalizePixelGrid(gen, { fromPx: OUTPX, logicalPx, deps: { sharp } });
    // 代码层硬恢复受保护(邻块)像素 → 接缝零误差（不靠模型自觉；且必须是后处理的最后一步）。
    out = overlap ? await restoreProtectedPixels(gen, overlap.templateBuf, overlap.maskBuf, { deps: { sharp } }) : gen;
    okCount++;
  } catch (e) {
    console.log(`[seamless-global] (${block.row},${block.col}) ✗ ${e.message} → 降级用语义控制图色块`);
    out = controlCropUp; // 降级：用确定性语义控制图作皮，bundle 仍可玩（绝不抛出、绝不泄漏 key）
    fallbackCount++;
  }
  await sharp(out).png().toFile(`${OUT}/skin-${block.row}-${block.col}.png`);
  generated.set(block.id, await sharp(out).resize(OUTPX, OUTPX, { fit: "fill" }).png().toBuffer());

  // 是否真出图 vs 降级色块：代码层量化自检（噪点/道路占比/相对样板的像素尺度一致性），不信任「API 200」。
  const isFallback = out === controlCropUp;
  let statusLabel;
  if (isFallback) {
    statusLabel = "⚠ 降级(语义控制图色块)";
  } else {
    const review = await reviewVisualQuality(out, { roadColorHint: SEMANTIC_CONTROL_LEGEND.road, referenceBuffer: board });
    statusLabel = review.pass
      ? `✓ 真实出图(groundNoiseScore=${review.groundNoiseScore.toFixed(3)}, pixelScaleConsistency=${review.pixelScaleConsistency == null ? "n/a" : review.pixelScaleConsistency.toFixed(3)})`
      : `⚠ 质量自检未过(${review.issues.join("; ")})`;
  }
  console.log(`[seamless-global] (${block.row},${block.col}) ${(tile && tile.area) || ""} ${statusLabel} (邻块参考 ${neighbors.length}${hasPreview ? "，含全局预览" : ""}${tileHasBridge ? "，含桥 mask" : ""})`);
}

if (PILOT) {
  console.log(`\n[seamless-global] PILOT 完成：样板 + 1 块（${okCount} 真实出图 / ${fallbackCount} 降级）-> ${OUT}`);
  console.log(`[seamless-global] 请人工检查 ${OUT}/style-board.png 与 ${OUT}/skin-${order[0].row}-${order[0].col}.png 后再决定是否去掉 --pilot 生成剩余 8 块。`);
  process.exit(0);
}

// 拼图（行主序覆盖整图）。
const layers = [];
for (let r = 0; r < bp.n; r++) for (let c = 0; c < bp.n; c++) { const b = generated.get(`q_${r}_${c}`); if (!b) continue; layers.push({ input: b, left: c * OUTPX, top: r * OUTPX }); }
if (layers.length) await sharp({ create: { width: OUTPX * bp.n, height: OUTPX * bp.n, channels: 4, background: "#ffffff" } }).composite(layers).png().toFile(`${OUT}/skinned-stitched.png`);
console.log(`[seamless-global] 完成 ${okCount}/${bp.n * bp.n} 真实出图、${fallbackCount}/${bp.n * bp.n} 降级 -> ${OUT}`);
