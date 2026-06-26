import { describe, it, expect } from "vitest";
import {
  STRUCTURED_OUTPUT_MODES,
  resolveStructuredOutputMode,
  getStructuredOutputAttemptModes,
  isUnsupportedJsonModeError,
  stripMarkdownFences,
  extractJSONObject,
  escapeControlCharsInStrings,
  cleanupTrailingCommas,
  parsePossiblyMalformedJSON,
} from "../shared/structured-output.mjs";

// WX-HARNESS-REQ-002 / WX-HARNESS-TEST-002 — 现状行为测试（只读现状，不改逻辑）。
// 覆盖 shared/ 结构化输出解析的真实行为。

describe("structured-output: 模式解析", () => {
  it("resolveStructuredOutputMode 接受合法模式、回退非法值", () => {
    expect(resolveStructuredOutputMode("json_object")).toBe("json_object");
    expect(resolveStructuredOutputMode(undefined, "prompt_only")).toBe("prompt_only");
    expect(resolveStructuredOutputMode("不存在", undefined, STRUCTURED_OUTPUT_MODES.AUTO)).toBe("auto");
  });

  it("getStructuredOutputAttemptModes 按模式给出尝试顺序", () => {
    expect(getStructuredOutputAttemptModes("json_object")).toEqual(["json_object"]);
    expect(getStructuredOutputAttemptModes("prompt_only")).toEqual(["prompt_only"]);
    expect(getStructuredOutputAttemptModes("auto")).toEqual(["json_object", "prompt_only"]);
    expect(getStructuredOutputAttemptModes("auto", "prompt_only")).toEqual(["prompt_only"]);
  });

  it("isUnsupportedJsonModeError 识别不支持 json_object 的错误", () => {
    expect(
      isUnsupportedJsonModeError(
        new Error("response_format.type json_object is not supported"),
      ),
    ).toBe(true);
    expect(isUnsupportedJsonModeError(new Error("timeout"))).toBe(false);
  });
});

describe("structured-output: 文本清洗", () => {
  it("stripMarkdownFences 去掉 ```json 围栏", () => {
    expect(stripMarkdownFences('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(stripMarkdownFences('{"a":1}')).toBe('{"a":1}');
  });

  it("extractJSONObject 从噪声文本里抽取首个完整对象", () => {
    expect(extractJSONObject('前缀 {"a": {"b": 2}} 后缀')).toBe('{"a": {"b": 2}}');
    expect(extractJSONObject("没有对象")).toBeNull();
  });

  it("cleanupTrailingCommas 去掉对象/数组尾逗号", () => {
    expect(cleanupTrailingCommas('{"a":1,}')).toBe('{"a":1}');
    expect(cleanupTrailingCommas('[1,2,]')).toBe("[1,2]");
  });

  it("escapeControlCharsInStrings 转义字符串内的真实换行", () => {
    const out = escapeControlCharsInStrings('{"a":"x\ny"}');
    expect(out).toBe('{"a":"x\\ny"}');
    expect(() => JSON.parse(out)).not.toThrow();
  });
});

describe("structured-output: parsePossiblyMalformedJSON 端到端", () => {
  it("解析带围栏 + 尾逗号 + 控制字符的脏 JSON", () => {
    const dirty = '```json\n{"reason":"行1\n行2","tags":["a",],}\n```';
    const parsed = parsePossiblyMalformedJSON(dirty) as {
      reason: string;
      tags: string[];
    };
    expect(parsed.reason).toBe("行1\n行2");
    expect(parsed.tags).toEqual(["a"]);
  });

  it("完全无法解析时抛错", () => {
    expect(() => parsePossiblyMalformedJSON("这里没有任何 JSON")).toThrow();
  });
});
