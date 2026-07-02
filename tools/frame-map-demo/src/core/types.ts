// 地图扩展 Demo 的核心类型。坐标采用「世界单位」（world units）= 中心源图尺寸的倍数，
// 中心 tile = {x:0,y:0,width:1,height:1}；像素尺寸单独由 unitW/unitH（源图自然像素宽高）承载。
// 这样世界坐标与 DOM 显示像素/缩放彻底解耦（spec 六：显示缩放和世界坐标分开）。

/** 四边羽化，单位=百分比 0..50（沿该边向内渐变到不透明的深度占 tile 该维度的百分比）。 */
export type Feather = { top: number; right: number; bottom: number; left: number };

/** 一块地图 tile。x/y/width/height 均为世界单位（可为负）。 */
export type MapTile = {
  id: string;               // 规范化 tileKey "x,y"（见 geometry.tileKey）
  x: number;                // 世界单位，原点在中心源图左上，y 向下，可负
  y: number;
  width: number;            // 世界单位（中心图=1）
  height: number;
  status: "empty" | "complete";
  sourceTileId?: string;    // 由哪个已完成 tile 扩展而来（仅记录来源，非权威）
  imageUrl?: string;        // 运行时图像引用（object URL / data URL）；完成态才有
  feather: Feather;
};

/** 水平/垂直重叠率（0..0.95），默认 0.15。 */
export type Overlap = { horizontal: number; vertical: number };

/** 一个 tile 的像素矩形（用于模板合成/导出/相交判定）。 */
export type PixelRect = { left: number; top: number; width: number; height: number; right: number; bottom: number };

/** splitSegments 的一段。 */
export type Segment = { start: number; size: number };

/** 一个 tile 矩形规格（世界单位），expansion 生成结果。 */
export type TileRectSpec = { x: number; y: number; width: number; height: number };

/** 扩展方向。 */
export type Direction = "up" | "down" | "left" | "right";

/** 可序列化的项目状态。 */
export type Project = {
  version: number;
  overlap: Overlap;
  tiles: MapTile[];
};
