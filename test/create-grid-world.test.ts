import { describe, it, expect } from "vitest";
import {
  detectStyleKeywords,
  enforcePixelStyleDefault,
  buildSpriteArgsForCharacter,
  deriveWorldVisualContext,
} from "../generators/worldgen/create-grid-world.mjs";

// WX-GEN-REQ-017（像素风硬默认）/ WX-GEN-REQ-019（角色精灵参数拼装）—— 纯函数、确定性、可进 CI。

describe("detectStyleKeywords：画风关键词检测", () => {
  it("识别像素风关键词（中英文）", () => {
    expect(detectStyleKeywords("一个像素风小镇").hasPixelKeyword).toBe(true);
    expect(detectStyleKeywords("a pixel art village").hasPixelKeyword).toBe(true);
    expect(detectStyleKeywords("PIXEL town").hasPixelKeyword).toBe(true);
  });

  it("识别其它已知画风关键词，不误判为像素风", () => {
    const r = detectStyleKeywords("一个写实风格的中世纪城堡");
    expect(r.hasPixelKeyword).toBe(false);
    expect(r.hasOtherStyleKeyword).toBe(true);
    expect(r.matched).toContain("写实");
  });

  it("普通无画风描述两者皆否", () => {
    const r = detectStyleKeywords("江南水乡古镇，河道纵横，茶馆与船坊");
    expect(r.hasPixelKeyword).toBe(false);
    expect(r.hasOtherStyleKeyword).toBe(false);
    expect(r.matched).toEqual([]);
  });
});

describe("enforcePixelStyleDefault：像素风硬默认策略", () => {
  it("用户已指定像素风 → 原样返回，不重复注入", () => {
    const prompt = "赛博朋克像素风夜市";
    const r = enforcePixelStyleDefault(prompt);
    expect(r.prompt).toBe(prompt);
    expect(r.injected).toBe(false);
  });

  it("用户指定了其它画风 → 尊重用户，不覆盖", () => {
    const prompt = "写实风格的现代都市";
    const r = enforcePixelStyleDefault(prompt);
    expect(r.prompt).toBe(prompt);
    expect(r.injected).toBe(false);
    expect(r.reason).toContain("写实");
  });

  it("未指定任何画风 → 确定性注入像素风后缀", () => {
    const prompt = "江南水乡古镇";
    const r = enforcePixelStyleDefault(prompt);
    expect(r.injected).toBe(true);
    expect(r.prompt).toContain(prompt);
    expect(r.prompt.toLowerCase()).toContain("pixel");
  });

  it("确定性：同输入两次调用逐字段一致", () => {
    const a = enforcePixelStyleDefault("一个古老的港口城市");
    const b = enforcePixelStyleDefault("一个古老的港口城市");
    expect(a).toEqual(b);
  });
});

describe("buildSpriteArgsForCharacter：角色精灵 CLI 参数拼装", () => {
  it("appearanceHint 存在时优先用作 desc", () => {
    const profile = {
      id: "npc_1",
      name: "老周",
      role: "酒吧老板",
      appearanceHint: "深红围裙，机械左眼，寸头",
      personality: "豪爽",
    };
    const args = buildSpriteArgsForCharacter(profile, {
      worldDir: "/tmp/world",
      worldVisualContext: "赛博朋克近未来夜城",
      provider: "apimart",
    });
    expect(args.id).toBe("npc_1");
    expect(args.name).toBe("老周");
    expect(args.role).toBe("酒吧老板");
    expect(args.desc).toBe("深红围裙，机械左眼，寸头");
    expect(args.worldVisualContext).toBe("赛博朋克近未来夜城");
    expect(args.worldDir).toBe("/tmp/world");
    expect(args.provider).toBe("apimart");
  });

  it("appearanceHint 缺失时回退 role+personality 拼接", () => {
    const profile = { id: "npc_2", name: "薇薇", role: "居民", personality: "开朗" };
    const args = buildSpriteArgsForCharacter(profile, { worldDir: "/tmp/world" });
    expect(args.desc).toBe("居民，开朗");
    expect(args.provider).toBe("apimart"); // 默认值
  });

  it("缺少 id 时抛错（不产出半成品调用）", () => {
    expect(() => buildSpriteArgsForCharacter({}, { worldDir: "/tmp/world" })).toThrow();
  });
});

describe("deriveWorldVisualContext：世界视觉基调推导", () => {
  it("由 globalStyle 的 era/palette/mood 拼接", () => {
    const worldDesign = {
      globalStyle: { era: "赛博朋克近未来", palette: "霓虹青、品红", mood: "潮湿夜色" },
    };
    expect(deriveWorldVisualContext(worldDesign)).toBe("赛博朋克近未来，霓虹青、品红，潮湿夜色");
  });

  it("globalStyle 缺失时回退 worldDescription", () => {
    const worldDesign = { worldDescription: "一个江南水乡古镇" };
    expect(deriveWorldVisualContext(worldDesign)).toBe("一个江南水乡古镇");
  });

  it("全部缺失时返回空字符串", () => {
    expect(deriveWorldVisualContext({})).toBe("");
  });
});
