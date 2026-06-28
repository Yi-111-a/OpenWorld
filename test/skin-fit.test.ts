import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  fitToWorldSize,
  applyBackgroundSkin,
} from "../generators/map/src/skin-pipeline.mjs";

// WX-GEN-REQ-004 / WX-GEN-TEST-004 — 缩放贴合为背景皮肤；碰撞文件字节不变。

// 替身 sharp：记录 resize 调用，返回一个标记其目标尺寸的 buffer（验证传入的 W/H 与 fit）。
function makeFakeSharp(rec: { resize?: { w: number; h: number; opts: unknown } }) {
  return (_input: Buffer) => {
    const api = {
      resize(w: number, h: number, opts: unknown) {
        rec.resize = { w, h, opts };
        return api;
      },
      png() {
        return api;
      },
      async toBuffer() {
        return Buffer.from(`fitted-${rec.resize!.w}x${rec.resize!.h}`);
      },
    };
    return api;
  };
}

describe("fitToWorldSize：以 fit:fill 缩放到精确世界尺寸", () => {
  it("用目标 (W,H) 调用 resize 且 fit=fill", async () => {
    const rec: { resize?: { w: number; h: number; opts: unknown } } = {};
    const out = await fitToWorldSize(Buffer.from("src"), 1600, 1024, { sharp: makeFakeSharp(rec) });
    expect(rec.resize).toEqual({ w: 1600, h: 1024, opts: { fit: "fill" } });
    expect(out.toString()).toBe("fitted-1600x1024");
  });
});

describe("applyBackgroundSkin：覆盖背景、备份程序化图、不动 walkable", () => {
  let mapDir: string;
  const bgOriginal = Buffer.from("PROCEDURAL-BACKGROUND-BYTES");
  const walkableOriginal = JSON.stringify({ gridWidth: 4, gridHeight: 4, tileSize: 16, grid: [[0]] });

  beforeAll(() => {
    mapDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-skin-"));
    fs.writeFileSync(path.join(mapDir, "06-background.png"), bgOriginal);
    fs.writeFileSync(path.join(mapDir, "05-walkable-grid.json"), walkableOriginal);
  });
  afterAll(() => {
    fs.rmSync(mapDir, { recursive: true, force: true });
  });

  it("背景被替换、备份 = 原程序化背景、walkable 字节完全不变", async () => {
    const prevOff = process.env.WX_OFFLINE;
    process.env.WX_OFFLINE = "1"; // 强制设计层离线，杜绝任何网络。
    const rec: { resize?: { w: number; h: number; opts: unknown } } = {};
    try {
      const result = await applyBackgroundSkin({
        mapDir,
        world: { worldName: "测试世界", worldDescription: "测试" },
        map: { name: "测试图", mapDescription: "测试地块" },
        worldSize: { width: 64, height: 64 },
        // 出图替身：返回一张小 PNG 占位（内容不重要，会被 fake sharp 接管）。
        genImage: async () => Buffer.from("RAW-AI-IMAGE"),
        // 审查替身：直接通过。
        reviewImage: async () => ({ pass: true }),
        deps: { sharp: makeFakeSharp(rec) },
      });
      expect(result.changed).toBe(true);
    } finally {
      if (prevOff !== undefined) process.env.WX_OFFLINE = prevOff;
      else delete process.env.WX_OFFLINE;
    }

    const bgAfter = fs.readFileSync(path.join(mapDir, "06-background.png"));
    expect(Buffer.compare(bgAfter, bgOriginal), "背景应已被替换").not.toBe(0);
    expect(bgAfter.toString()).toBe("fitted-64x64");

    const backup = fs.readFileSync(path.join(mapDir, "06-background.procedural.png"));
    expect(Buffer.compare(backup, bgOriginal), "备份应等于原程序化背景").toBe(0);

    const walkableAfter = fs.readFileSync(path.join(mapDir, "05-walkable-grid.json"), "utf-8");
    expect(walkableAfter, "walkable grid 字节不得改变").toBe(walkableOriginal);
  });
});
