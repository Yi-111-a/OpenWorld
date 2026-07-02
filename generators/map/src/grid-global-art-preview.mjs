// generators/map/src/grid-global-art-preview.mjs
// WX-GEN-REQ-016（拟）—「全局美术预览图」：全局 Blueprint 去棋盘管线的美感层（env 门控、不进 CI、可降级）。
//   node generators/map/src/grid-global-art-preview.mjs <design.json> <outDir> [--pilot]
//
// 分层职责（不是互相替代，是三层各司其职）：
//   Blueprint（既有）  —— 玩法真值：碰撞/道路/建筑/门/portal，永不由图片决定。
//   干净语义控制图（本脚本用、grid-semantic-control.mjs 产）—— 空间结构："大致什么在大致什么地方"。
//   本脚本：全局美术预览 —— 一张整世界中分辨率成品参考图，只决定"大致长什么样"（配色/纹理密度/
//     树木画法/水岸风格/道路材质/建筑外观/环境道具密度/光照/构图），不是最终游戏背景、不参与碰撞。
//   FrameRonin（既有 seam-core/overlap-template，grid-global-seamless-skin.mjs 用）—— 分块无缝。
//
// 本脚本只做「全局预览」这一件事：干净语义图（松散参照，只要求道路/水/建筑大致位置对、
// 功能区不互换）+ 风格样板（复用已有或新生成）+ 世界文字描述 → 一张 global-art-preview.png。
// 红线：LLM/图像不改权威状态（只产美术参考，不参与后续 collision/portal）；同 seed 不保证图像
// 逐字节复现（真实 API 非确定性属预期，仅结构/碰撞保持确定性）；env 门控、可降级、不进 CI、不泄漏 key。

import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, "../../../.env") });
const { readFileSync, existsSync } = await import("fs");
const sharp = (await import("sharp")).default;
const { buildGlobalWorldBlueprint } = await import("./grid-global-blueprint.mjs");
const { renderSemanticControlPng, renderBridgeMaskPng, SEMANTIC_CONTROL_LEGEND } = await import("./grid-semantic-control.mjs");
const { resolveStyle, pixelStylePhrase } = await import("./grid-style.mjs");
const { reviewVisualQuality } = await import("./visual-quality-review.mjs");

const MODEL = process.env.IMAGE_GEN_MODEL;
const BASE = (process.env.IMAGE_GEN_BASE_URL || "").replace(/\/+$/, "");
const KEY = process.env.IMAGE_GEN_API_KEY || "";
const PREVIEW_PX = Number(process.env.GRID_WORLD_PREVIEW_PX || 2048); // 全局预览边长（Seedream 要求 ≥1920²）

// 与 grid-global-seamless-skin.mjs 同构的多图参考调用（本脚本独立持有一份，镜像既有约定：
// 各出图编排脚本各自内联这一小段，不额外抽公共模块，与 grid-world-skin.mjs / grid-world-seamless-skin.mjs
// / grid-global-seamless-skin.mjs 的既有写法一致）。
async function arkMultiRef(prompt, images, sizePx) {
  const body = { model: MODEL, prompt, image: images.map((b) => `data:image/png;base64,${Buffer.from(b).toString("base64")}`), size: `${sizePx}x${sizePx}`, response_format: "b64_json", watermark: false, n: 1 };
  const res = await fetch(`${BASE}/images/generations`, { method: "POST", headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 160)}`);
  const data = await res.json();
  const item = Array.isArray(data?.data) ? data.data[0] : null;
  if (item?.b64_json) return Buffer.from(item.b64_json, "base64");
  if (item?.url) { const r = await fetch(item.url); return Buffer.from(await r.arrayBuffer()); }
  throw new Error("no image in multiref response");
}

const design = JSON.parse(readFileSync(process.argv[2], "utf8"));
const OUT = process.argv[3];
const CLI_ARGS = process.argv.slice(4);
const SKIP = CLI_ARGS.includes("--skip"); // 显式跳过（离线/无 key 场景）：不生成，调用方据此回退到"无全局预览"的旧输入组合。
// 可选的画风参考图（本机路径，通过 CLI 传入、不写死进源码——CLAUDE.md 红线：不提交本机绝对路径）。
// 仅用于给模型一个"整体质感/清晰度/材质密度"的参照，不改变本项目的玩法红线（去屋顶剖视/中式建筑/正俯视）。
const styleRefArg = CLI_ARGS.find((a) => a.startsWith("--style-ref="));
const STYLE_REF_PATH = styleRefArg ? styleRefArg.slice("--style-ref=".length) : (process.env.GRID_WORLD_STYLE_REF_IMAGE || "");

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

if (SKIP) {
  console.log("[art-preview] --skip：不生成全局预览，调用方应回退到「无预览」的输入组合。");
  process.exit(0);
}

const STYLE = resolveStyle();
const stylePhrase = pixelStylePhrase(design.paletteHint);

// 干净语义控制图（1px/格）→ nearest 放大到出图尺寸，作为「松散」空间参照（非逐像素服从）。
const controlBufSmall = await renderSemanticControlPng(bp, { deps: { sharp } });
const controlUpscaled = await sharp(controlBufSmall).resize(PREVIEW_PX, PREVIEW_PX, { kernel: "nearest" }).png().toBuffer();

// 整世界桥 mask（白=桥、蓝=水、黑=其余）→ 让预览也明确「桥跨的精确位置」，避免黄路穿水/孤桥。
const bridgeMaskSmall = await renderBridgeMaskPng(bp, { deps: { sharp } });
const bridgeMaskUpscaled = await sharp(bridgeMaskSmall).resize(PREVIEW_PX, PREVIEW_PX, { kernel: "nearest" }).png().toBuffer();
const hasAnyBridge = (bp.bridges || []).length > 0;

// POI/地标清单（给模型知道"什么地标大致在哪个方位"，增强构图合理性，不是坐标指令）。
const poiList = (bp.pois || []).map((p) => `${p.area || p.kind}(${p.kind})`).join("、");

const legendDesc = Object.entries(SEMANTIC_CONTROL_LEGEND)
  .map(([k, [r, g, b]]) => `${k}=rgb(${r},${g},${b})`).join("；");

// 若已存在风格样板（复用既有 tile-render 流程产出的 style-board.png），一并作为多图参考；没有则只用控制图。
//
// 注意：STYLE_REF_PATH（用户提供的真实截图参考）故意【不】作为图像参考传给出图 API——实测直接把一张
// 构图具体、细节丰富的真实截图塞进多图参考，模型会整体照抄其构图/建筑/配色（曾产出与参考图几乎同构的
// 农场小屋+红顶+青贮塔布局，完全背离本世界的中式园林主题与去屋顶剖视红线），风险和效果都不可接受。
// 因此只允许从这张图里提取的文字风格描述进入 prompt（见下方 STYLE_REF_DESC），不读取/不上传其像素数据。
const boardPath = join(OUT, "images", "style-board.png");
const hasBoard = existsSync(boardPath);
const hasStyleRef = !!STYLE_REF_PATH && existsSync(STYLE_REF_PATH);
const refs = [controlUpscaled, ...(hasAnyBridge ? [bridgeMaskUpscaled] : []), ...(hasBoard ? [readFileSync(boardPath)] : [])];
const refParts = ["①干净语义控制图", ...(hasAnyBridge ? ["②桥梁 mask（白=桥跨精确位置、蓝=水）"] : []), ...(hasBoard ? ["③画风样板"] : [])];
const refDesc = refParts.join("、");
const STYLE_REF_DESC = hasStyleRef
  ? `画面质感参考（仅文字描述、非图像）：整体色彩浓郁饱和、材质细节精致清晰；地面纹理干净不杂乱，`
    + `大色块之间用简洁的明暗层次过渡；装饰物（花箱、篱笆、灯具、小摆件）密集但沿路径/院墙边缘有序排列，`
    + `而非四处散落；每个物件都有清楚的轮廓描边与高光。`
  : "";

const prompt = [
  // 最强约束、放最前面：90 度正俯视是本项目硬性玩法要求（碰撞/坐标只在正交投影下才对得上），
  // 切顶剖视同样是硬性要求（地图上任何时候都要能直接看到室内），两者都必须排在提示词最前面、
  // 用最直接的措辞重复强调，避免被后面大段自由发挥描述稀释掉。
  `【最高优先级、不可违反】视角必须是完全垂直的正上方俯视（90度俯角、正交投影），如同从飞机正下方拍摄地面`,
  `——不是等距（isometric）、不是45度、不是2.5D、不是任何带透视消失点的斜视角。所有建筑、道路、水体、`,
  `树木在画面中都只能呈现"从正上方看到的平面轮廓"，不能有任何一面墙、一个屋顶斜面以立体透视的方式向`,
  `画面内侧倾斜显现——如果参考图里的建筑是斜45度或立体透视画法，必须改画成正俯视，不得照搬其视角。`,
  `【最高优先级、不可违反】每一栋可进入建筑都必须是完全去除屋顶的俯视剖面图——从正上方直接看到室内地板、`,
  `家具与墙体轮廓，绝对不能画出完整屋顶、瓦片、茅草或任何遮盖建筑内部的顶面结构。这不是"史黛露谷式农场`,
  `游戏"那种外观有屋顶、进入后才看到内部的画法——本项目要求任何时候从地图上看，建筑内部都必须直接可见，`,
  `没有例外。`,
  `【最高优先级、不可违反】本世界所有建筑（含"庵/观/寺/庙"等宗教场所）一律为中国清代古典园林建筑风格——`,
  `朱漆或原木廊柱、雕花木窗棂、白墙灰砖或美人靠回廊。绝不允许出现日式神社/寺院元素——不得画鸟居、朱红`,
  `牌坊式独立门柱、石灯笼（一律替换为香炉或盆景假山石）、白色砂石庭院、注连绳；"temple/庵"在本世界中`,
  `是中式佛堂/庵堂，不是日式神社。`,
  `${STYLE.renderMode} 风格的完整世界俯视美术预览图（一整张连续世界，非分块拼贴）。`,
  `参考图：${refDesc}。语义控制图（${legendDesc}）只表达道路/水体/建筑/入口的**大致空间范围**，不是最终画风：`,
  `不得原样复制其纯色色块/锯齿边缘/占位形状作为最终美术，只需保证道路、水体、建筑的大致位置正确、各功能区不互换。`,
  hasAnyBridge
    ? `桥的处理（结构权威）：②桥梁 mask 里的白色区域精确标出每座桥跨的位置——桥就是"道路跨越水面的那一段路本身"。在白色处，普通路面必须中止改画成一座横跨水面、两端接岸、把道路连成不断通路的桥；桥面用与水流垂直的一排排木板+两侧连续矮栏杆画成（一眼可辨是桥），桥身笔直等宽、与两端路面齐平。严禁：让土路/石板路原样铺过水面（路不能压在水上）、在河边另画脱节的孤桥、画断桥/半截桥/散落原木/独木舟；桥身之外的水面保持干净纯水面，不得有深色团块。陆地上的道路一律画成路面材质，不得凭空出现桥。`
    : `本世界没有桥：任何道路都不得跨越/压在水面上，也不要画任何桥。`,
  `画面清晰度要求：整体画面必须干净利落、一眼能分清"这是草地/这是路/这是墙"，不要让草地/灌木的斑点纹理`,
  `过于琐碎密集导致画面显得杂乱刺眼——大色块之间用少量、克制的明暗层次过渡即可，重点细节（建筑门窗、`,
  `家具、桥梁栏杆）可以精致，但地表大面积纹理应该简洁统一。`,
  `环境道具（篱笆、花箱、灯笼、路牌等）应更热闹丰富，但须**有组织地**沿路径与建筑周边规律摆放，`,
  `不是稀疏点缀、也不是杂乱堆砌。`,
  STYLE_REF_DESC,
  `严禁出现任何人形/动物轮廓——包括建筑内部、窗边、家具旁、路上——一律不得暗示或画出人物剪影。`,
  `整图从任意一角到另一角，都必须使用同一套材质笔触、同一套光照方向、同一种像素颗粒大小——如同一位画师一次性画完，不得分区块、不得出现任何独立的小方框/卡片/图例式样的区域。`,
  `世界地标/功能区（大致方位不必精确对应控制图坐标，只需大致合理）：${poiList}。`,
  stylePhrase,
  design.originalPrompt ? `世界设定：${design.originalPrompt}` : "",
  "整图必须铺满、不得留白。",
].filter(Boolean).join(" ");

console.log(`[art-preview] 生成全局美术预览…（${PREVIEW_PX}×${PREVIEW_PX}，风格 ${STYLE.id}，参考 ${refDesc}）`);
console.log(`[art-preview] prompt 预览（前 200 字）：${prompt.slice(0, 200)}...`);

const raw = await arkMultiRef(prompt, refs, PREVIEW_PX);
const preview = await sharp(raw).resize(PREVIEW_PX, PREVIEW_PX, { fit: "fill" }).png().toBuffer();
await sharp(preview).png().toFile(`${OUT}/global-art-preview.png`);

// 自检（无参考/无路色提示时只算 groundNoiseScore——用于"是不是又变成噪点"的第一道防线）。
const review = await reviewVisualQuality(preview, { roadColorHint: SEMANTIC_CONTROL_LEGEND.road });
console.log(`[art-preview] 已存 -> ${OUT}/global-art-preview.png`);
console.log(`[art-preview] 自检：groundNoiseScore=${review.groundNoiseScore.toFixed(3)}（越低越好）| roadVisualDominance=${review.roadVisualDominance?.toFixed(3)} | pass=${review.pass}`);
if (!review.pass) console.log(`[art-preview] issues: ${review.issues.join("; ")}`);
