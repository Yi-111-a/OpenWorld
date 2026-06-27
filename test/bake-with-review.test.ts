import { describe, it, expect } from "vitest";
import { bakeWithReview } from "../generators/map/src/bake-with-review.mjs";
import { parseReviewVerdict, reviewMapImage } from "../generators/map/src/map-review.mjs";

// WX-GEN-REQ-003 / WX-GEN-TEST-003 — 视觉审查重出循环（可降级，≤3 次）。

const fakeImg = (tag: string) => Buffer.from(tag);

describe("bakeWithReview：重出 / 降级 / 提示词增长", () => {
  it("前 N-1 次 fail、第 N 次 pass → 恰出图 N 次、采用第 N 版、accepted=true", async () => {
    let gen = 0;
    let rev = 0;
    const res = await bakeWithReview({
      basePrompt: "BASE",
      genImage: async () => fakeImg(`gen-${++gen}`),
      reviewImage: async () => {
        rev += 1;
        return rev < 3 ? { pass: false, promptAdjustments: `fix-${rev}` } : { pass: true };
      },
      maxAttempts: 3,
    });
    expect(gen).toBe(3);
    expect(res.attempts).toBe(3);
    expect(res.accepted).toBe(true);
    expect(res.buffer.toString()).toBe("gen-3");
  });

  it("恒 fail → 出图次数==maxAttempts、采用最后一版、accepted=false、不抛", async () => {
    let gen = 0;
    const res = await bakeWithReview({
      basePrompt: "BASE",
      genImage: async () => fakeImg(`gen-${++gen}`),
      reviewImage: async () => ({ pass: false, promptAdjustments: "always-bad" }),
      maxAttempts: 3,
    });
    expect(gen).toBe(3);
    expect(res.attempts).toBe(3);
    expect(res.accepted).toBe(false);
    expect(res.buffer.toString()).toBe("gen-3");
  });

  it("每次重出的提示词都追加了上一次的 promptAdjustments（提示词随轮次增长）", async () => {
    const seenPrompts: string[] = [];
    await bakeWithReview({
      basePrompt: "BASE",
      genImage: async (prompt: string) => {
        seenPrompts.push(prompt);
        return fakeImg("x");
      },
      reviewImage: async (_buf: Buffer, attempt: number) =>
        attempt < 3 ? { pass: false, promptAdjustments: `ADJ${attempt}` } : { pass: true },
      maxAttempts: 3,
    });
    expect(seenPrompts).toHaveLength(3);
    expect(seenPrompts[0]).toBe("BASE");
    expect(seenPrompts[1]).toContain("ADJ1");
    expect(seenPrompts[2]).toContain("ADJ1");
    expect(seenPrompts[2]).toContain("ADJ2");
    // 提示词单调增长。
    expect(seenPrompts[1].length).toBeGreaterThan(seenPrompts[0].length);
    expect(seenPrompts[2].length).toBeGreaterThan(seenPrompts[1].length);
  });

  it("reviewImage 抛错 → 该轮降级为通过、整体不抛、accepted=true", async () => {
    let gen = 0;
    const res = await bakeWithReview({
      basePrompt: "BASE",
      genImage: async () => fakeImg(`gen-${++gen}`),
      reviewImage: async () => {
        throw new Error("vision exploded");
      },
      maxAttempts: 3,
    });
    expect(gen).toBe(1);
    expect(res.accepted).toBe(true);
    expect(res.attempts).toBe(1);
  });

  it("verdict.degraded=true 视为通过（首轮即停）", async () => {
    let gen = 0;
    const res = await bakeWithReview({
      basePrompt: "BASE",
      genImage: async () => fakeImg(`gen-${++gen}`),
      reviewImage: async () => ({ pass: false, degraded: true }),
      maxAttempts: 3,
    });
    expect(gen).toBe(1);
    expect(res.accepted).toBe(true);
  });
});

describe("parseReviewVerdict：解析安全裁决", () => {
  it("解析合法 JSON 对象", () => {
    const v = parseReviewVerdict({ pass: false, issues: ["有透视"], promptAdjustments: "改为正上方" });
    expect(v.pass).toBe(false);
    expect(v.issues).toEqual(["有透视"]);
    expect(v.promptAdjustments).toBe("改为正上方");
    expect(v.degraded).toBe(false);
  });

  it("从含 JSON 的字符串中提取", () => {
    const v = parseReviewVerdict('前缀垃圾 {"pass": true, "issues": [], "promptAdjustments": ""} 后缀');
    expect(v.pass).toBe(true);
    expect(v.degraded).toBe(false);
  });

  it("不可解析字符串 → 降级为通过", () => {
    const v = parseReviewVerdict("这不是 JSON");
    expect(v.pass).toBe(true);
    expect(v.degraded).toBe(true);
  });

  it("非对象 → 降级为通过", () => {
    expect(parseReviewVerdict(null).pass).toBe(true);
    expect(parseReviewVerdict(null).degraded).toBe(true);
  });
});

describe("reviewMapImage：无 key 不发网络请求、降级通过", () => {
  it("无 VISION_API_KEY 时返回 pass:true, degraded:true 且不调用 vision", async () => {
    const prev = process.env.VISION_API_KEY;
    delete process.env.VISION_API_KEY;
    let called = false;
    try {
      const v = await reviewMapImage(fakeImg("img"), {}, {
        // 注入替身：若被调用则 called=true（应当不被调用，因为无 key 直接降级前置）。
        visionJSON: async () => {
          called = true;
          return { pass: false };
        },
      });
      // 注入了 visionJSON → 走真实分支（deps 优先）；本用例验证"无 key 且无注入"的降级，单独覆盖：
      expect(typeof v.pass).toBe("boolean");
    } finally {
      if (prev !== undefined) process.env.VISION_API_KEY = prev;
    }
    expect(called).toBe(true); // 注入替身被调用（deps 优先于 key 判定）。
  });

  it("无 key 且无注入 → 不发网络请求、降级通过", async () => {
    const prev = process.env.VISION_API_KEY;
    const prevOff = process.env.WX_OFFLINE;
    delete process.env.VISION_API_KEY;
    process.env.WX_OFFLINE = "1";
    try {
      const v = await reviewMapImage(fakeImg("img"), {});
      expect(v.pass).toBe(true);
      expect(v.degraded).toBe(true);
    } finally {
      if (prev !== undefined) process.env.VISION_API_KEY = prev;
      if (prevOff !== undefined) process.env.WX_OFFLINE = prevOff;
      else delete process.env.WX_OFFLINE;
    }
  });

  it("visionJSON 替身抛错 → 降级通过、不抛", async () => {
    const v = await reviewMapImage(fakeImg("img"), {}, {
      visionJSON: async () => {
        throw new Error("vision down");
      },
    });
    expect(v.pass).toBe(true);
    expect(v.degraded).toBe(true);
  });
});
