import { describe, it, expect } from "vitest";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { readFileSync, writeFileSync, rmSync } from "fs";
// WX-GEN-REQ-016 — 出图硬约束提示词外部化（prompts.json）+ 逐字符一致 + 损坏回退。
// 期望常量为「抽取前源码里的原字符串」，逐字符复制而来（防回归锚点）：运行期从模块 / 外部化
// 拼装取到的完整提示词必须与之逐字符相等。见 spec/015 WX-GEN-REQ-016 / AC-GEN-016。
import { pixelStylePhrase, PIXEL_STYLE_PHRASE_TEMPLATE_FALLBACK } from "../generators/map/src/grid-style.mjs";
import { MAP_REVIEW_INSTRUCTION, GRID_TILE_SCALE_INSTRUCTION } from "../generators/map/src/map-review.mjs";
import { loadPromptBlocks, getBlock, DEFAULT_PROMPTS_PATH } from "../generators/map/prompts/load-prompts.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROMPTS_JSON = join(__dirname, "../generators/map/prompts/prompts.json");

// —— 抽取前源码里的原字符串（逐字符复制，作为防回归锚点）——
// grid-style.mjs pixelStylePhrase("北宋汴京") 的完整输出：
const EXPECTED_PIXEL_HINT = "完全正俯视、正交投影的高清2D像素游戏地图（非等距、非45度、非插画、非写实绘画）；清晰深色像素描边；统一世界色板；可进入/重点建筑切顶露出室内地面、墙体、入口与家具；像素尺寸与线条稳定；【尺度基准：以一个站立的玩家角色为基本单位——门洞约等于一个角色的宽度可供其走入；床/桌/柜台/货架/炉/砧等家具按\"够一个人使用\"的尺寸绘制，约为角色的1~2倍占地，绝不夸张占满房间；房间紧凑可走、地面留出明显的活动空地；建筑是有人生活的实用房屋，不是空旷的巨型展示盒】；无天空、无地平线、无远景、无景深、无镜头效果；无人物、动物、文字、数字、招牌字、UI、logo、水印。整体氛围：北宋汴京";
// map-review.mjs 的两段审查 instruction（拼接后的完整字符串）：
const EXPECTED_MAP = "你是 2D 俯视游戏地图的质检员。只输出一个 JSON 对象：{\"pass\": true|false, \"issues\": [\"...\"], \"promptAdjustments\": \"...\"}。判定这张地图是否满足：①严格正上方俯视（无透视 / 无侧视）；②画面内没有任何文字 / 招牌字 / 水印；③主要路面清晰、不被建筑或装饰遮挡；④画风统一、贴合场景；⑤可进入建筑为横切露出室内、入口为墙体缺口；⑥地图边界清晰。全部满足则 pass=true、issues=[]、promptAdjustments=\"\"；否则 pass=false，issues 列出问题，promptAdjustments 写一句可直接追加到出图提示词、用于纠正这些问题的中文补充约束。";
const EXPECTED_SCALE = "你是 2D 俯视像素游戏地图的【尺度质检员】。判断这张单格地图中物体相对【一个玩家角色】的大小是否合理。只输出一个 JSON：{\"pass\":true|false,\"scores\":{\"characterToDoorRatio\":0,\"characterToFurnitureRatio\":0,\"characterToRoomRatio\":0,\"enterability\":0,\"activitySpace\":0,\"functionLegibility\":0},\"issues\":[{\"type\":\"...\",\"message\":\"...\"}],\"promptAdjustments\":\"...\"}。评分 1=理想、0=严重失调：characterToDoorRatio=门宽约一个角色宽(可走入)；characterToFurnitureRatio=床/桌/柜台/炉/砧/货架约为角色1~2倍占地、未占满房间；characterToRoomRatio=房间相对角色紧凑可住、非空旷巨盒；enterability=入口为清晰墙体缺口可进入；activitySpace=房间地面留有明显活动空地；functionLegibility=家具/功能可辨认。问题 type 取：GIANT_BOX、OVERSIZED_FURNITURE、CHARACTER_TOO_SMALL、UNCLEAR_DOOR、NO_ACTIVITY_SPACE。当 characterToDoorRatio/characterToFurnitureRatio/characterToRoomRatio 任一<0.5，或 enterability/activitySpace<0.5 时 pass=false；否则 pass=true、issues=[]。promptAdjustments 写一句可直接追加到出图提示词、用于纠正尺度问题的中文补充约束。";
// grid-global-seamless-skin.mjs 的 STRUCT（含桥 / 不含桥两分支，"；" join 后完整字符串）：
const EXPECTED_STRUCT_WITH = "【最高优先级、不可违反】视角必须是完全垂直的正上方俯视（90度俯角、正交投影），如同从飞机正下方拍摄地面；——不是等距（isometric）、不是45度、不是2.5D、不是任何带透视消失点的斜视角；所有建筑、道路、水体、；树木都只能呈现\"从正上方看到的平面轮廓\"，不能有任何一面墙、一个屋顶斜面以立体透视方式向画面内侧倾斜；显现，也不能让墙体/建筑呈现旋转45度的菱形轮廓——建筑外框必须与本块画面边缘保持横平竖直；【最高优先级、不可违反】本块建筑必须完全去除屋顶、俯视直接看到室内地板/墙体/家具——不是\"史黛露谷式；农场游戏\"那种外观有完整屋顶、进入后才看到内部的画法；即便②全局预览参考图里的建筑显示了屋顶，也必须；忽略该细节，本块的建筑一律画成完全切顶的剖视图，没有例外；【最高优先级、不可违反】\"庵/观/寺/庙\"等宗教建筑最容易被画成带有歇山顶/硬山顶等传统坡屋顶（这是此类；建筑最典型的外观特征）——本项目明确要求即使是这类建筑，也必须去除该典型坡屋顶，从正上方看只能看到；室内地面、供桌/蒲团/佛龛等陈设与墙体轮廓，绝不能画出任何屋脊、瓦片、坡面等屋顶结构，没有例外；【最高优先级、不可违反】本世界所有建筑（含\"庵/观/寺/庙\"等宗教场所）一律为中国清代古典园林建筑风格；——朱漆或原木廊柱、雕花木窗棂、白墙灰砖或美人靠回廊，与②全局预览参考图里已经出现的红墙院落风格一致；；绝不允许出现日式神社/寺院元素——不得画鸟居、朱红牌坊式独立门柱、石灯笼（石灯笼式摆件一律替换为香炉；或盆景假山石）、白色砂石庭院、注连绳；\"temple/庵\"在本世界中是中式佛堂/庵堂，不是日式神社，务必参考；②全局预览图中其他建筑的中式配色与结构，而非\"temple\"一词本身常见的联想画法；【最高优先级、不可违反】语义控制图中红色 buildingWall/米色 buildingFloor 像素出现在哪里、形状多大，；本块建筑就必须画在完全相同的位置与范围——控制图里是建筑的地方才能画建筑，控制图里没有建筑（只有；草地/花田/道路/水体等地表色）的地方绝对不能凭空画出建筑、院墙或房间；即使本块的身份文字描述提到；\"庵/院/斋\"等建筑类名称，也只代表这一整片区域的主题氛围，不代表本块画面中央一定要有一栋建筑——；如果控制图在本块内完全没有 buildingWall/buildingFloor 像素，就只画开阔的地表环境（道路、花园、水岸、；假山、树木等），把建筑感受体现在环境道具的精致程度上即可，不得强行画出建筑外墙将画面填满；【最高优先级、不可违反】若本块确实有建筑：控制图中白色 entrance 缺口是墙体上唯一的开口位置——该处；外墙必须明显中断、露出一段与内部地板同材质的通道，从室外能一眼看到该缺口通向室内，不得画成完整无；缺口的封闭四面墙（那样会让建筑看起来无法进入）；严格保持语义控制图中道路/水体/建筑/入口的位置、形状与大小（结构为权威）；本块内的家具/摊位/树木/地标细节可自由发挥、不必逐一对应控制图；地表材质要求：草地/泥地/花圃/石板路等大面积地表必须画出像素材质纹理——成簇色块+2~4阶明暗（如经典像素农场游戏的草丛画法：一撮一撮有边界的深浅草丛），绝非逐像素随机噪点/椒盐噪点/电视雪花式抖动；【最高优先级、不可违反】桥就是\"道路跨越水面的那一段路本身\"，不是水边的装饰物。②桥梁 mask 里的白色区域；精确定义了桥跨的位置、朝向与长度：在该白色范围内，普通土路/石板路面必须【中止】，改画成一座桥面；；桥面要横跨整条蓝色水体、把两岸的道路连成一条不断的通路（road→桥→road 连续可走）；严禁的错误画法：① 让黄色土路/石板路继续原样铺过河面（路不能直接压在水上）；② 在河面旁边另画一座与；道路脱节的孤桥；③ 把桥画成河岸边的装饰、断桥、或没搭到对岸的半截桥——桥必须真正落在水上、两端都接岸；桥的画法要一眼认出是桥：桥面由一排排与水流方向垂直的木板拼接（枕木/栈道感，木板边界清晰可数），两侧；各有一道连续矮栏杆，桥身笔直、前后等宽、与两端路面齐平衔接；不得画成散落原木、独木舟/小船、悬空断桩；【重要】桥两端与水面交界处、以及桥身之外的水面，必须是干净的纯水面（水波高光即可），绝不能出现任何；深色/黑色团块（船、木筏、石墩、阴影团块等不明物体）；若需桥墩，须是与桥面同色系、紧贴桥身垂直入水的方正木/石墩；门洞画法：门洞处（控制图中的白色 entrance 缺口）只画出与之位置一致的可通行地面（与两侧墙体自然衔接、露出内部地板即可），绝不额外画出实体门扇/门框/门把手等门物件造型，避免视觉上显得被堵住；以一个玩家角色为基本单位：门洞宽度约一个角色宽、家具按够一人用绘制(角色1~2倍占地、不占满房间)、房间紧凑可走留活动空地；建筑为醒目实用、装饰讲究的有人居住房屋、切顶露内饰，绝非空旷巨型展示盒或潦草简陋的色块盒子；整体配色偏暖饱和；环境道具（篱笆、花箱、灯笼、路牌等）更热闹丰富但须有组织地沿路径/建筑周边规律摆放，不是稀疏点缀也不是杂乱堆砌；【重要】篱笆/栏杆/围栏等条状装饰物只能沿道路两侧边缘平行摆放（作为路缘装饰），绝不能横跨在道路/桥面；正中央或任何位置挡住通行——控制图中标记为 road/bridge 的整条路径宽度范围内必须完全空出、不放置任何；会显得\"挡路\"的条状/栏杆状物体，让人一眼能看出这条路从头到尾都能顺畅走过去；画面清晰度要求（严格执行）：整体画面必须干净利落、一眼能分清\"这是草地/这是路/这是墙/这是花圃\"——地表；大面积区域（草地、灌木、花圃、水面）只用 2~3 阶明暗色块表现质感，色块要够大、边界清楚，绝不能用大量；细碎的小色点/小色块铺满整片区域（那样即使不是随机噪点，视觉上也会显得密密麻麻、刺眼杂乱、不够清晰）；；花圃/灌木等装饰性植被同理——用少数几丛边界清晰的团状色块表现，而不是撒满整块区域的密集小碎点；；所有轮廓（建筑、家具、桥梁、道路边缘）用统一粗细的清晰深色描边，让每个物体都轮廓分明、一眼可辨；；重点细节（建筑门窗、家具、桥梁栏杆）可以精致复杂，但地表大面积纹理必须简洁、克制、易读；严禁出现任何人形/动物轮廓——包括建筑内部、窗边、家具旁——一律不得暗示或画出人物剪影（角色由客户端运行时单独渲染，绝不烘焙进背景）；严禁出现风格突兀的棋盘状/网格状色块拼接、色彩断层或局部与整体画风不一致的区域——整图风格必须统一连贯";
const EXPECTED_STRUCT_WITHOUT = "【最高优先级、不可违反】视角必须是完全垂直的正上方俯视（90度俯角、正交投影），如同从飞机正下方拍摄地面；——不是等距（isometric）、不是45度、不是2.5D、不是任何带透视消失点的斜视角；所有建筑、道路、水体、；树木都只能呈现\"从正上方看到的平面轮廓\"，不能有任何一面墙、一个屋顶斜面以立体透视方式向画面内侧倾斜；显现，也不能让墙体/建筑呈现旋转45度的菱形轮廓——建筑外框必须与本块画面边缘保持横平竖直；【最高优先级、不可违反】本块建筑必须完全去除屋顶、俯视直接看到室内地板/墙体/家具——不是\"史黛露谷式；农场游戏\"那种外观有完整屋顶、进入后才看到内部的画法；即便②全局预览参考图里的建筑显示了屋顶，也必须；忽略该细节，本块的建筑一律画成完全切顶的剖视图，没有例外；【最高优先级、不可违反】\"庵/观/寺/庙\"等宗教建筑最容易被画成带有歇山顶/硬山顶等传统坡屋顶（这是此类；建筑最典型的外观特征）——本项目明确要求即使是这类建筑，也必须去除该典型坡屋顶，从正上方看只能看到；室内地面、供桌/蒲团/佛龛等陈设与墙体轮廓，绝不能画出任何屋脊、瓦片、坡面等屋顶结构，没有例外；【最高优先级、不可违反】本世界所有建筑（含\"庵/观/寺/庙\"等宗教场所）一律为中国清代古典园林建筑风格；——朱漆或原木廊柱、雕花木窗棂、白墙灰砖或美人靠回廊，与②全局预览参考图里已经出现的红墙院落风格一致；；绝不允许出现日式神社/寺院元素——不得画鸟居、朱红牌坊式独立门柱、石灯笼（石灯笼式摆件一律替换为香炉；或盆景假山石）、白色砂石庭院、注连绳；\"temple/庵\"在本世界中是中式佛堂/庵堂，不是日式神社，务必参考；②全局预览图中其他建筑的中式配色与结构，而非\"temple\"一词本身常见的联想画法；【最高优先级、不可违反】语义控制图中红色 buildingWall/米色 buildingFloor 像素出现在哪里、形状多大，；本块建筑就必须画在完全相同的位置与范围——控制图里是建筑的地方才能画建筑，控制图里没有建筑（只有；草地/花田/道路/水体等地表色）的地方绝对不能凭空画出建筑、院墙或房间；即使本块的身份文字描述提到；\"庵/院/斋\"等建筑类名称，也只代表这一整片区域的主题氛围，不代表本块画面中央一定要有一栋建筑——；如果控制图在本块内完全没有 buildingWall/buildingFloor 像素，就只画开阔的地表环境（道路、花园、水岸、；假山、树木等），把建筑感受体现在环境道具的精致程度上即可，不得强行画出建筑外墙将画面填满；【最高优先级、不可违反】若本块确实有建筑：控制图中白色 entrance 缺口是墙体上唯一的开口位置——该处；外墙必须明显中断、露出一段与内部地板同材质的通道，从室外能一眼看到该缺口通向室内，不得画成完整无；缺口的封闭四面墙（那样会让建筑看起来无法进入）；严格保持语义控制图中道路/水体/建筑/入口的位置、形状与大小（结构为权威）；本块内的家具/摊位/树木/地标细节可自由发挥、不必逐一对应控制图；地表材质要求：草地/泥地/花圃/石板路等大面积地表必须画出像素材质纹理——成簇色块+2~4阶明暗（如经典像素农场游戏的草丛画法：一撮一撮有边界的深浅草丛），绝非逐像素随机噪点/椒盐噪点/电视雪花式抖动；本块不含桥（②无桥梁 mask）：控制图中若有蓝色水体，任何道路都不得直接压过水面；本块内不要凭空画出任何桥；门洞画法：门洞处（控制图中的白色 entrance 缺口）只画出与之位置一致的可通行地面（与两侧墙体自然衔接、露出内部地板即可），绝不额外画出实体门扇/门框/门把手等门物件造型，避免视觉上显得被堵住；以一个玩家角色为基本单位：门洞宽度约一个角色宽、家具按够一人用绘制(角色1~2倍占地、不占满房间)、房间紧凑可走留活动空地；建筑为醒目实用、装饰讲究的有人居住房屋、切顶露内饰，绝非空旷巨型展示盒或潦草简陋的色块盒子；整体配色偏暖饱和；环境道具（篱笆、花箱、灯笼、路牌等）更热闹丰富但须有组织地沿路径/建筑周边规律摆放，不是稀疏点缀也不是杂乱堆砌；【重要】篱笆/栏杆/围栏等条状装饰物只能沿道路两侧边缘平行摆放（作为路缘装饰），绝不能横跨在道路/桥面；正中央或任何位置挡住通行——控制图中标记为 road/bridge 的整条路径宽度范围内必须完全空出、不放置任何；会显得\"挡路\"的条状/栏杆状物体，让人一眼能看出这条路从头到尾都能顺畅走过去；画面清晰度要求（严格执行）：整体画面必须干净利落、一眼能分清\"这是草地/这是路/这是墙/这是花圃\"——地表；大面积区域（草地、灌木、花圃、水面）只用 2~3 阶明暗色块表现质感，色块要够大、边界清楚，绝不能用大量；细碎的小色点/小色块铺满整片区域（那样即使不是随机噪点，视觉上也会显得密密麻麻、刺眼杂乱、不够清晰）；；花圃/灌木等装饰性植被同理——用少数几丛边界清晰的团状色块表现，而不是撒满整块区域的密集小碎点；；所有轮廓（建筑、家具、桥梁、道路边缘）用统一粗细的清晰深色描边，让每个物体都轮廓分明、一眼可辨；；重点细节（建筑门窗、家具、桥梁栏杆）可以精致复杂，但地表大面积纹理必须简洁、克制、易读；严禁出现任何人形/动物轮廓——包括建筑内部、窗边、家具旁——一律不得暗示或画出人物剪影（角色由客户端运行时单独渲染，绝不烘焙进背景）；严禁出现风格突兀的棋盘状/网格状色块拼接、色彩断层或局部与整体画风不一致的区域——整图风格必须统一连贯";
// grid-global-seamless-skin.mjs 的样板 board 提示词模板（含 ${STYLE.renderMode} / ${stylePhrase} 两插值）：
const EXPECTED_BOARD_TEMPLATE = "${STYLE.renderMode} 像素材质参考表，正俯视平铺：草地/水/石板路/墙/室内地板/屋顶/柜台/床/炉/砧/货架/桌/摊位/木箱/花圃/地标石，统一像素尺寸与描边。另在一角画\"尺寸校准小样\"：一个正俯视像素玩家角色紧挨一扇门和一张床并排，门约一个角色宽、床约角色1.5~2倍占地，仅供尺寸参考、不代表地图中出现人物。${stylePhrase} 除校准小样外仅材质小样，无场景无文字。";

// —— 复现 grid-global-seamless-skin.mjs 的运行期拼装（该文件是即时执行脚本、不可安全 import；
//    其提示词来源是 load-prompts.mjs 读取的 prompts.json，故此处从同一 loader + 同一拼装逻辑取运行期值）——
function runtimeStruct(blocks, hasBridge) {
  const head = getBlock(blocks, "seamless-skin.struct.head", "");
  const withB = getBlock(blocks, "seamless-skin.struct.bridge-with", "");
  const withoutB = getBlock(blocks, "seamless-skin.struct.bridge-without", "");
  const tail = getBlock(blocks, "seamless-skin.struct.tail", "");
  return [head, hasBridge ? withB : withoutB, tail].join("；");
}
function runtimeBoard(blocks, renderMode, stylePhrase) {
  return getBlock(blocks, "seamless-skin.style-board", "").replace("{{renderMode}}", renderMode).replace("{{stylePhrase}}", stylePhrase);
}

describe("出图硬约束提示词外部化（WX-GEN-REQ-016 / AC-GEN-016）", () => {
  it("AC1 grid-style.pixelStylePhrase 逐字符一致（固定 paletteHint 实参）", () => {
    expect(pixelStylePhrase("北宋汴京")).toBe(EXPECTED_PIXEL_HINT);
  });

  it("AC1 map-review 两段 instruction 逐字符一致", () => {
    expect(MAP_REVIEW_INSTRUCTION).toBe(EXPECTED_MAP);
    expect(GRID_TILE_SCALE_INSTRUCTION).toBe(EXPECTED_SCALE);
  });

  it("AC1 seamless-skin 的 STRUCT（含桥/不含桥）与 board 模板逐字符一致（从同一 loader + 同一拼装取运行期值）", () => {
    const blocks = loadPromptBlocks(); // 与脚本同源、同路径
    expect(blocks).not.toBeNull();
    expect(runtimeStruct(blocks, true)).toBe(EXPECTED_STRUCT_WITH);
    expect(runtimeStruct(blocks, false)).toBe(EXPECTED_STRUCT_WITHOUT);
    // board 模板本身逐字符一致（占位 {{renderMode}}/{{stylePhrase}} 还原成 ${...} 后与原模板等价）；
    // 用两个可分辨实参验证替换后与原模板同样替换的结果一致。
    const rm = "top-down pixel art", sp = "STYLE-PHRASE-SENTINEL";
    const origBoard = EXPECTED_BOARD_TEMPLATE.replace("${STYLE.renderMode}", rm).replace("${stylePhrase}", sp);
    expect(runtimeBoard(blocks, rm, sp)).toBe(origBoard);
  });

  it("AC1 pixelStylePhrase 空 paletteHint 分支也逐字符一致（占位替换为空串）", () => {
    // 原实现：paletteHint 为空 → 结尾不含"整体氛围：..."。用 EXPECTED_PIXEL_HINT 去掉尾部氛围段作对照。
    const expectedEmpty = EXPECTED_PIXEL_HINT.replace("整体氛围：北宋汴京", "");
    expect(pixelStylePhrase("")).toBe(expectedEmpty);
  });

  it("AC2 回退路径：坏路径 / 损坏 JSON → loadPromptBlocks 返回 null，模块经 getBlock 回退到内置常量，拼出相同提示词", () => {
    // 不存在的路径 → null
    expect(loadPromptBlocks(join(__dirname, "__no_such_prompts__.json"))).toBeNull();
    // 损坏 JSON（写临时坏文件到 scratchpad 外的 test 目录邻近临时名，读后即删）——用注入路径，不动仓库 prompts.json。
    const badPath = join(__dirname, "__corrupt_prompts__.json");
    // 损坏内容解析失败：写一个语法错误的 JSON 临时文件，断言返回 null，随后删除。
    writeFileSync(badPath, "{ this is : not, valid json ]");
    try {
      expect(loadPromptBlocks(badPath)).toBeNull();
    } finally {
      rmSync(badPath, { force: true });
    }
    // 结构非法（无 blocks）→ null
    const noBlocksPath = join(__dirname, "__noblocks_prompts__.json");
    writeFileSync(noBlocksPath, JSON.stringify({ version: 1, changelog: [] }));
    try {
      expect(loadPromptBlocks(noBlocksPath)).toBeNull();
    } finally {
      rmSync(noBlocksPath, { force: true });
    }
    // getBlock 在 blocks=null 时回退到 fallback：拼出的字符串与外部化前一致。
    const nullBlocks = loadPromptBlocks(join(__dirname, "__no_such_prompts__.json"));
    // 证 getBlock 走 fallback 分支：blocks=null → 返回传入的 fallback（此处用 EXPECTED_MAP 作 fallback）。
    expect(getBlock(nullBlocks, "map-review.map-review-instruction", EXPECTED_MAP)).toBe(EXPECTED_MAP);
    expect(getBlock(nullBlocks, "any-missing-key", "SENTINEL")).toBe("SENTINEL");
    // grid-style 模块导出的内置 fallback 常量：套用同一 {{paletteHint}} 替换后必须逐字符等于外部化前输出，
    // 即"prompts.json 缺失/损坏 → 回退内置常量 → 拼出相同提示词"（不降级出图能力）得证。
    const pixelFromFallback = PIXEL_STYLE_PHRASE_TEMPLATE_FALLBACK.replace("{{paletteHint}}", "整体氛围：北宋汴京");
    expect(pixelFromFallback).toBe(EXPECTED_PIXEL_HINT);
  });

  it("AC3 prompts.json 含 version 与非空 changelog，且 blocks 覆盖全部外部化 key", () => {
    const j = JSON.parse(readFileSync(PROMPTS_JSON, "utf8"));
    expect(j.version).toBe(1);
    expect(Array.isArray(j.changelog)).toBe(true);
    expect(j.changelog.length).toBeGreaterThan(0);
    for (const key of [
      "seamless-skin.style-board",
      "seamless-skin.struct.head",
      "seamless-skin.struct.bridge-with",
      "seamless-skin.struct.bridge-without",
      "seamless-skin.struct.tail",
      "grid-style.pixel-style-phrase",
      "map-review.map-review-instruction",
      "map-review.grid-tile-scale-instruction",
    ]) {
      expect(typeof j.blocks[key]).toBe("string");
      expect(j.blocks[key].length).toBeGreaterThan(0);
    }
    // DEFAULT_PROMPTS_PATH 指向真实文件
    expect(readFileSync(DEFAULT_PROMPTS_PATH, "utf8").length).toBeGreaterThan(0);
  });
});
