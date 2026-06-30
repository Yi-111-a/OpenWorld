// generators/map/src/grid-style.mjs
// 九宫格「像素风 Style Bible」+ 草图色块图例。纯数据 / 纯函数，无 sharp / 无 IO。
// 默认像素风（GRID_WORLD_RENDER_STYLE=pixel）；保留非像素（工笔）为可选模式。

export const PIXEL_STYLE_BIBLE = {
  id: "worldx-topdown-pixel-v1",
  renderMode: "top-down pixel art",
  projection: "orthographic",
  cameraAngle: 90,
  buildingMode: "cutaway-visible-interiors",
  pixelScale: 2,
  paletteMode: "shared-world-palette",
  outlineMode: "clean-dark-pixel-outline",
  shadowMode: "minimal-directional-pixel-shadow",
  detailDensity: "medium-high",
  charactersBakedIntoBackground: false,
};

// 非像素（工笔）可选模式 —— 兼容旧路径。
export const PAINTERLY_STYLE = { id: "worldx-topdown-painterly-v1", renderMode: "top-down gongbi painted", projection: "orthographic", cameraAngle: 90, buildingMode: "cutaway-visible-interiors", charactersBakedIntoBackground: false };

/** 选风格（默认 pixel；env GRID_WORLD_RENDER_STYLE=painterly 切回工笔）。 */
export function resolveStyle(opt) {
  const s = opt || process.env.GRID_WORLD_RENDER_STYLE || "pixel";
  return s === "painterly" ? PAINTERLY_STYLE : PIXEL_STYLE_BIBLE;
}

// 草图色块 → 中文语义（喂出皮提示词，让模型知道每色什么意思；含新家具/地标/锚点）。
export const SKIN_LEGEND =
  "草地=绿；水面/池=蓝；道路=土黄；桥=深棕；树/竹/林=深绿；室内地板/敞亭=米色；院墙/建筑外框=棕；假山石=灰；花圃=粉；" +
  "摊位棚=橙；推车/木桶/木箱=暖棕灰；柜台=红棕；床=蓝灰；炉灶=橙红；铁砧=深灰；货架=黄棕；桌案=浅棕；地标/牌坊/井=青灰；互动点地面=浅米黄";

// 像素风一句话画风提示（拼进出图提示词的画风段）。含【角色为基准】的尺度约束。
export function pixelStylePhrase(paletteHint) {
  return `完全正俯视、正交投影的高清2D像素游戏地图（非等距、非45度、非插画、非写实绘画）；清晰深色像素描边；统一世界色板；可进入/重点建筑切顶露出室内地面、墙体、入口与家具；像素尺寸与线条稳定；【尺度基准：以一个站立的玩家角色为基本单位——门洞约等于一个角色的宽度可供其走入；床/桌/柜台/货架/炉/砧等家具按"够一个人使用"的尺寸绘制，约为角色的1~2倍占地，绝不夸张占满房间；房间紧凑可走、地面留出明显的活动空地；建筑是有人生活的实用房屋，不是空旷的巨型展示盒】；无天空、无地平线、无远景、无景深、无镜头效果；无人物、动物、文字、数字、招牌字、UI、logo、水印。${paletteHint ? "整体氛围：" + paletteHint : ""}`;
}
