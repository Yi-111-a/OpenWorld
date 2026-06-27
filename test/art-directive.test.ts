import { describe, it, expect } from "vitest";
import {
  buildArtDirective,
  buildOfflineArtDirective,
  sanitizeDirective,
  FORBIDDEN_TOKENS,
} from "../generators/map/src/art-directive.mjs";

// WX-GEN-REQ-001 / WX-GEN-TEST-001 — 设计层 art 指令：确定性 + 无违禁词 + 在线失败回退。

const world = { worldName: "汴京", worldDescription: "宋朝汴京夜市", contentLanguage: "zh" };
const map = { name: "主街", mapDescription: "工笔画夜市主街", mapPlan: { buildingMode: "mostly_scenic" } };

describe("buildOfflineArtDirective：确定性 + 无违禁词", () => {
  it("同一 (world, map) 两次返回逐字符一致且非空", () => {
    const a = buildOfflineArtDirective(world, map);
    const b = buildOfflineArtDirective(world, map);
    expect(a).toBe(b);
    expect(a.length).toBeGreaterThan(0);
  });

  it("不同 map 产出不同指令（哈希选取生效）", () => {
    const a = buildOfflineArtDirective(world, map);
    const b = buildOfflineArtDirective(world, { name: "衙门", mapDescription: "宋代衙门庭院", mapPlan: { buildingMode: "mostly_enterable" } });
    expect(a).not.toBe(b);
  });

  it("返回串不含任何违禁词", () => {
    const polluted = {
      worldName: "有人物和文字的世界 characters and text",
      worldDescription: "people walking 招牌字 watermark 水印",
    };
    const out = buildOfflineArtDirective(polluted, { name: "人群广场 people square", mapDescription: "满是文字 text 的剧情 story" });
    for (const tok of FORBIDDEN_TOKENS) {
      expect(out.toLowerCase().includes(tok.toLowerCase()), `不应含违禁词 "${tok}"`).toBe(false);
    }
    expect(out.length).toBeGreaterThan(0);
  });
});

describe("sanitizeDirective：剔除违禁词", () => {
  it("移除所有违禁词且不留空白脏尾", () => {
    const out = sanitizeDirective("，，正上方俯视的地图 with people 和 文字 text，，");
    for (const tok of FORBIDDEN_TOKENS) {
      expect(out.toLowerCase().includes(tok.toLowerCase())).toBe(false);
    }
    expect(out.startsWith("，")).toBe(false);
    expect(out.endsWith("，")).toBe(false);
  });
});

describe("buildArtDirective：在线失败回退确定性", () => {
  it("注入抛错的 chatJSON 替身 → 回退确定性指令、不抛", async () => {
    const offline = buildOfflineArtDirective(world, map);
    const out = await buildArtDirective(world, map, {
      chatJSON: async () => {
        throw new Error("network down");
      },
    });
    expect(out).toBe(offline);
  });

  it("注入返回脏数据（含违禁词）的替身 → 清洗后无违禁词、非空", async () => {
    const out = await buildArtDirective(world, map, {
      chatJSON: async () => ({ directive: "正上方俯视的夜市 with people 文字 text 招牌字" }),
    });
    for (const tok of FORBIDDEN_TOKENS) {
      expect(out.toLowerCase().includes(tok.toLowerCase())).toBe(false);
    }
    expect(out.length).toBeGreaterThan(0);
  });

  it("替身返回空 directive → 回退确定性指令", async () => {
    const offline = buildOfflineArtDirective(world, map);
    const out = await buildArtDirective(world, map, { chatJSON: async () => ({ directive: "" }) });
    expect(out).toBe(offline);
  });
});
