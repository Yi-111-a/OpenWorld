import { describe, it, expect } from "vitest";
// 角色尺度审查解析（WX-GEN-REQ-011 图像软门，纯函数；真实视觉 env 门控不进 CI）。
import { parseScaleVerdict, reviewGridTileScale, GRID_TILE_SCALE_INSTRUCTION } from "../generators/map/src/map-review.mjs";

describe("grid 角色尺度审查解析（WX-GEN-REQ-011）", () => {
  it("审查指令含尺度判据（门/家具/房间/角色比例 + 问题类型）", () => {
    for (const k of ["characterToDoorRatio", "characterToFurnitureRatio", "characterToRoomRatio", "GIANT_BOX", "OVERSIZED_FURNITURE", "CHARACTER_TOO_SMALL"]) {
      expect(GRID_TILE_SCALE_INSTRUCTION).toContain(k);
    }
  });

  it("parseScaleVerdict：合法 JSON → 结构化裁决；分值钳[0,1]；非法 issue type 归 GENERIC", () => {
    const v = parseScaleVerdict('{"pass":false,"scores":{"characterToDoorRatio":0.3,"characterToRoomRatio":1.5},"issues":[{"type":"GIANT_BOX","message":"巨盒"},{"type":"WAT","message":"x"},"裸字符串"],"promptAdjustments":"缩小房间"}');
    expect(v.pass).toBe(false);
    expect(v.scores.characterToDoorRatio).toBe(0.3);
    expect(v.scores.characterToRoomRatio).toBe(1); // 钳到 1
    expect(v.issues.find((i: any) => i.type === "GIANT_BOX")).toBeTruthy();
    expect(v.issues.find((i: any) => i.message === "x")?.type).toBe("GENERIC"); // 非法 type → GENERIC
    expect(v.issues.find((i: any) => i.message === "裸字符串")?.type).toBe("GENERIC");
    expect(v.promptAdjustments).toBe("缩小房间");
    expect(v.degraded).toBe(false);
  });

  it("parseScaleVerdict：不可解析 → 降级为通过（缺分按 1，不误判失败）", () => {
    const v = parseScaleVerdict("模型抽风了没有 JSON");
    expect(v.pass).toBe(true);
    expect(v.degraded).toBe(true);
    const v2 = parseScaleVerdict('{"pass":true}');
    expect(v2.scores.characterToDoorRatio).toBe(1); // 缺分→1
  });

  it("reviewGridTileScale：无 vision key → 降级通过（不发网络、不抛、不泄漏）", async () => {
    const r = await reviewGridTileScale(Buffer.from("img"), { area: "御街" }, {}); // 无注入、无 key
    expect(r.pass).toBe(true);
    expect(r.degraded).toBe(true);
  });

  it("reviewGridTileScale：注入替身视觉 → 真实裁决", async () => {
    const fake = async () => '{"pass":false,"scores":{"characterToFurnitureRatio":0.2},"issues":[{"type":"OVERSIZED_FURNITURE","message":"床太大"}],"promptAdjustments":"缩小床"}';
    const r = await reviewGridTileScale(Buffer.from("img"), {}, { visionJSON: fake });
    expect(r.pass).toBe(false);
    expect(r.issues[0].type).toBe("OVERSIZED_FURNITURE");
  });
});
