import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { buildConditioner } from "../generators/map/src/seam-conditioning.mjs";

// WX-MAP-REQ-012 / WX-GEN-TEST-012 — Ark 图生图接通（请求体 / 分支命中 / 降级）。
// 模块在加载时读取 IMAGE_GEN_* 常量 → 先设 env 再 resetModules + 动态 import。

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let editImage: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let buildArkEditBody: any;
const saved: Record<string, string | undefined> = {};

beforeAll(async () => {
  for (const k of ["IMAGE_GEN_PROVIDER", "IMAGE_GEN_BASE_URL", "IMAGE_GEN_MODEL", "IMAGE_GEN_API_KEY", "IMAGE_GEN_SIZE", "WX_OFFLINE"]) {
    saved[k] = process.env[k];
  }
  process.env.IMAGE_GEN_PROVIDER = "volcengine-ark";
  process.env.IMAGE_GEN_BASE_URL = "https://ark.example/api/v3";
  process.env.IMAGE_GEN_MODEL = "doubao-seedream-test";
  process.env.IMAGE_GEN_API_KEY = "dummy-key";
  process.env.IMAGE_GEN_SIZE = "2048x2048";
  delete process.env.WX_OFFLINE;
  vi.resetModules();
  const mod = await import("../generators/map/src/models/gemini-flash-img.mjs");
  editImage = mod.editImage;
  buildArkEditBody = mod.buildArkEditBody;
});

afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("buildArkEditBody：图生图请求体含参考图", () => {
  it("含 model / 非空 image(base64 data-url) / size / response_format", () => {
    const body = buildArkEditBody("画一条延续的路", Buffer.from("PNGDATA"));
    expect(body.model).toBe("doubao-seedream-test");
    expect(typeof body.image).toBe("string");
    expect(body.image.startsWith("data:image/png;base64,")).toBe(true);
    expect(body.image.length).toBeGreaterThan("data:image/png;base64,".length);
    expect(body.prompt).toContain("延续");
    expect(body.response_format).toBe("b64_json");
    expect(body.size).toBe("2048x2048");
  });
});

describe("editImage：Ark 分支命中（注入 fake fetch）", () => {
  it("POST 到 /images/generations 且 body 含参考图 image 字段", async () => {
    const tinyPngB64 = Buffer.from("FAKEPNG").toString("base64");
    let calledUrl = "";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let calledBody: any = null;
    const fakeFetch = vi.fn(async (url: string, init: { body: string }) => {
      calledUrl = url;
      calledBody = JSON.parse(init.body);
      return { ok: true, json: async () => ({ data: [{ b64_json: tinyPngB64 }] }) } as unknown as Response;
    });
    vi.stubGlobal("fetch", fakeFetch);

    const out = await editImage("接缝处道路延续", Buffer.from("REFIMG"), { logStep: "test-ark-edit" });
    expect(calledUrl).toContain("/images/generations");
    expect(calledBody.image, "请求体应含参考图").toBeTruthy();
    expect(String(calledBody.image).startsWith("data:image/png;base64,")).toBe(true);
    expect(Buffer.isBuffer(out)).toBe(true);
    expect(out.toString()).toBe("FAKEPNG");
  });
});

describe("buildConditioner：图生图失败 → 降级 text-to-image（不抛）", () => {
  it("editImage 抛错时调用 textToImage 回退，整体不抛", async () => {
    let textCalled = false;
    const conditioner = buildConditioner({
      editImage: async () => {
        throw new Error("ark img2img unsupported");
      },
      textToImage: async () => {
        textCalled = true;
        return Buffer.from("t2i-fallback");
      },
      stitchRefs: async () => Buffer.from("ref"),
      instructionFor: () => "画图指令",
    });
    const buf = await conditioner({ id: "q_0_1" }, [{ id: "q_0_0" }], "p", 1);
    expect(textCalled).toBe(true);
    expect(buf.toString()).toBe("t2i-fallback");
  });

  it("editImage 成功时不调用 textToImage", async () => {
    let textCalled = false;
    const conditioner = buildConditioner({
      editImage: async () => Buffer.from("edited"),
      textToImage: async () => {
        textCalled = true;
        return Buffer.from("t2i");
      },
      stitchRefs: async () => Buffer.from("ref"),
      instructionFor: () => "指令",
    });
    const buf = await conditioner({ id: "q_1_1" }, [{ id: "q_1_0" }, { id: "q_0_1" }], "p", 1);
    expect(textCalled).toBe(false);
    expect(buf.toString()).toBe("edited");
  });
});
