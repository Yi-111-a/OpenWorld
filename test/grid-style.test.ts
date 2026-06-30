import { describe, it, expect, afterEach } from "vitest";
// 像素 Style Bible + 出皮图例（WX-GEN-REQ-011，确定性部分）。真实出图 env 门控、不进 CI。
import { PIXEL_STYLE_BIBLE, resolveStyle, SKIN_LEGEND, pixelStylePhrase } from "../generators/map/src/grid-style.mjs";

const saved = process.env.GRID_WORLD_RENDER_STYLE;
afterEach(() => { if (saved === undefined) delete process.env.GRID_WORLD_RENDER_STYLE; else process.env.GRID_WORLD_RENDER_STYLE = saved; });

describe("grid 像素 Style Bible（WX-GEN-REQ-011）", () => {
  it("默认像素风（正俯视/正交/切顶内饰/角色不烘焙）", () => {
    delete process.env.GRID_WORLD_RENDER_STYLE;
    const s = resolveStyle();
    expect(s.id).toBe(PIXEL_STYLE_BIBLE.id);
    expect(s.projection).toBe("orthographic");
    expect(s.cameraAngle).toBe(90);
    expect(s.buildingMode).toBe("cutaway-visible-interiors");
    expect(s.charactersBakedIntoBackground).toBe(false);
  });

  it("env GRID_WORLD_RENDER_STYLE=painterly 切回工笔（保留可选模式）", () => {
    process.env.GRID_WORLD_RENDER_STYLE = "painterly";
    expect(resolveStyle().id).toContain("painterly");
    expect(resolveStyle("pixel").id).toBe(PIXEL_STYLE_BIBLE.id); // 显式 opt 覆盖 env
  });

  it("像素提示词包含硬约束（正俯视 + 切顶内饰 + 禁人物/文字/等距）", () => {
    const p = pixelStylePhrase("北宋汴京");
    for (const must of ["正俯视", "切顶", "无人物", "文字", "等距"]) expect(p).toContain(must);
    expect(p).toContain("北宋汴京");
  });

  it("SKIN_LEGEND 覆盖新家具/地标色块（床/柜台/炉/砧/货架/地标）", () => {
    for (const k of ["床", "柜台", "炉", "铁砧", "货架", "地标"]) expect(SKIN_LEGEND).toContain(k);
  });
});
