import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  interactionsReview,
  interactionsVisionJSON,
  interactionsReviewAvailable,
} from "../generators/map/src/models/gemini-interactions.mjs";

// WX-GEN-REQ-003（Gemini Interactions 审查后端）— 请求/响应解析 + 鲁棒文本提取 + 错误抛出（调用方降级）。

const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of ["GEMINI_INTERACTIONS_API_KEY", "GEMINI_INTERACTIONS_BASE_URL", "WX_OFFLINE"]) saved[k] = process.env[k];
  process.env.GEMINI_INTERACTIONS_API_KEY = "dummy-gemini-key";
  process.env.GEMINI_INTERACTIONS_BASE_URL = "https://gen.example/v1beta";
  delete process.env.WX_OFFLINE;
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const img = Buffer.from("PNGBYTES");

describe("interactionsReviewAvailable", () => {
  it("有 key 且非离线 → true；WX_OFFLINE=1 → false", () => {
    expect(interactionsReviewAvailable()).toBe(true);
    process.env.WX_OFFLINE = "1";
    expect(interactionsReviewAvailable()).toBe(false);
  });
});

describe("interactionsReview：请求体 + 嵌套文本提取", () => {
  it("POST 到 /interactions、带 x-goog-api-key、body 含 image base64", async () => {
    let url = "";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let init: any = null;
    const fetchImpl = async (u: string, i: unknown) => {
      url = u;
      init = i;
      return { ok: true, json: async () => ({ output: [{ content: [{ text: '{"pass":true,"issues":[],"promptAdjustments":""}' }] }] }) } as unknown as Response;
    };
    const text = await interactionsReview("审查这张图", img, { fetchImpl });
    expect(url).toContain("/interactions");
    expect(init.headers["x-goog-api-key"]).toBe("dummy-gemini-key");
    const body = JSON.parse(init.body);
    expect(body.input.some((p: { type: string }) => p.type === "image")).toBe(true);
    const imgPart = body.input.find((p: { type: string }) => p.type === "image");
    expect(typeof imgPart.data).toBe("string");
    expect(imgPart.data.length).toBeGreaterThan(0);
    expect(text).toContain("pass");
  });

  it("从不同响应 schema 变体里都能提出文本", async () => {
    const shapes = [
      { candidates: [{ content: { parts: [{ text: "verdict-A" }] } }] },
      { output: "verdict-B" },
      { message: { content: "verdict-C" } },
    ];
    for (const shape of shapes) {
      const text = await interactionsReview("x", img, { fetchImpl: async () => ({ ok: true, json: async () => shape }) as unknown as Response });
      expect(text.startsWith("verdict-")).toBe(true);
    }
  });

  it("非 ok 响应 → 抛错（不回显响应体）", async () => {
    await expect(
      interactionsReview("x", img, { fetchImpl: async () => ({ ok: false, status: 429, text: async () => "quota" }) as unknown as Response }),
    ).rejects.toThrow(/429/);
  });

  it("无 key → 抛错", async () => {
    delete process.env.GEMINI_INTERACTIONS_API_KEY;
    await expect(interactionsReview("x", img, { fetchImpl: async () => ({ ok: true, json: async () => ({}) }) as unknown as Response })).rejects.toThrow();
  });
});

describe("interactionsVisionJSON：从文本提取裁决 JSON", () => {
  it("解析含 JSON 的文本为对象", async () => {
    const fetchImpl = async () =>
      ({ ok: true, json: async () => ({ output: [{ text: '前缀 {"pass":false,"issues":["有透视"],"promptAdjustments":"改正上方"} 后缀' }] }) }) as unknown as Response;
    const v = await interactionsVisionJSON("审查", [img], { fetchImpl });
    expect(v.pass).toBe(false);
    expect(v.issues).toEqual(["有透视"]);
  });
});
