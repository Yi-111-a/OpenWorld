import { describe, it, expect } from "vitest";
import {
  assembleMapPrompt,
  imageGenAvailable,
  skinSkipReason,
  arkSizeForWorld,
} from "../generators/map/src/skin-pipeline.mjs";
import { buildOfflineArtDirective } from "../generators/map/src/art-directive.mjs";

// WX-GEN-REQ-002 / WX-GEN-TEST-002 — art 指令套原版模板 + 无 key 跳过（不发网络请求）。

describe("assembleMapPrompt：art 指令套原版 17 条硬约束模板", () => {
  const directive = buildOfflineArtDirective(
    { worldName: "汴京", worldDescription: "宋朝汴京夜市" },
    { name: "主街", mapDescription: "工笔画夜市主街" },
  );
  const prompt = assembleMapPrompt(directive);

  it("提示词包含该 art 指令文本", () => {
    expect(prompt.includes(directive)).toBe(true);
  });

  it("提示词包含原版模板的关键硬约束（正上方/俯视 + 无人物/无文字）", () => {
    expect(prompt.includes("正上方") || prompt.includes("俯视")).toBe(true);
    expect(prompt.includes("人物")).toBe(true);
    expect(prompt.includes("文字")).toBe(true);
  });
});

describe("无 key 跳过：不发网络请求", () => {
  it("无 IMAGE_GEN_API_KEY 时 imageGenAvailable=false 且给出跳过原因", () => {
    const prev = process.env.IMAGE_GEN_API_KEY;
    const prevOff = process.env.WX_OFFLINE;
    delete process.env.IMAGE_GEN_API_KEY;
    delete process.env.WX_OFFLINE; // 仅验证"缺 key"分支，先排除 WX_OFFLINE 短路。
    try {
      expect(imageGenAvailable()).toBe(false);
      expect(typeof skinSkipReason()).toBe("string");
      expect(skinSkipReason()).toContain("IMAGE_GEN_API_KEY");
    } finally {
      if (prev !== undefined) process.env.IMAGE_GEN_API_KEY = prev;
      if (prevOff !== undefined) process.env.WX_OFFLINE = prevOff;
    }
  });

  it("WX_OFFLINE=1 时一律跳过", () => {
    const prevOff = process.env.WX_OFFLINE;
    const prevKey = process.env.IMAGE_GEN_API_KEY;
    process.env.WX_OFFLINE = "1";
    process.env.IMAGE_GEN_API_KEY = "dummy";
    try {
      expect(imageGenAvailable()).toBe(false);
      expect(skinSkipReason()).toContain("WX_OFFLINE");
    } finally {
      if (prevOff !== undefined) process.env.WX_OFFLINE = prevOff;
      else delete process.env.WX_OFFLINE;
      if (prevKey !== undefined) process.env.IMAGE_GEN_API_KEY = prevKey;
      else delete process.env.IMAGE_GEN_API_KEY;
    }
  });
});

describe("arkSizeForWorld：达标 + 16 对齐 + 比例一致", () => {
  for (const [W, H] of [[1600, 1024], [1920, 1080], [320, 320], [1024, 1600]]) {
    it(`(${W}x${H}) 像素≥3,686,400、长宽 16 对齐、比例偏差<1%`, () => {
      const { width, height } = arkSizeForWorld(W, H);
      expect(width * height).toBeGreaterThanOrEqual(3686400);
      expect(width % 16).toBe(0);
      expect(height % 16).toBe(0);
      const ratioDev = Math.abs(width / height - W / H) / (W / H);
      expect(ratioDev).toBeLessThan(0.01);
      // 确定性：两次一致。
      const again = arkSizeForWorld(W, H);
      expect(again.size).toBe(`${width}x${height}`);
    });
  }
});
