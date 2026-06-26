import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  setWorldDir,
  loadWorldConfig,
  loadSceneConfig,
  reloadConfigs,
} from "../server/src/utils/config-loader.js";

// WX-HARNESS-REQ-002 / WX-HARNESS-TEST-002
// WX-HARNESS-AC-002 要求：≥1 个用例加载内置世界 library/worlds/* 的 config，
// 并断言 locations / 邻接图 / worldSize 结构。只读现状，不改 server 逻辑。

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORLDS_DIR = path.join(REPO_ROOT, "library", "worlds");

function firstBuiltInWorldWithConfig(): string {
  const entries = fs
    .readdirSync(WORLDS_DIR)
    .map((name) => path.join(WORLDS_DIR, name))
    .filter((dir) => fs.existsSync(path.join(dir, "config", "world.json")));
  if (entries.length === 0) {
    throw new Error("没有找到带 config/world.json 的内置世界");
  }
  return entries.sort()[0];
}

describe("config-loader: 加载内置世界 config", () => {
  let worldDir: string;

  beforeAll(() => {
    worldDir = firstBuiltInWorldWithConfig();
    setWorldDir(worldDir);
  });

  afterAll(() => {
    reloadConfigs();
  });

  it("loadWorldConfig 读出 locations 与每个 location 的结构", () => {
    const wc = loadWorldConfig();
    expect(Array.isArray(wc.locations)).toBe(true);
    expect(wc.locations.length).toBeGreaterThan(0);
    for (const loc of wc.locations) {
      expect(typeof loc.id).toBe("string");
      expect(loc.id.length).toBeGreaterThan(0);
      expect(Array.isArray(loc.objects)).toBe(true);
      expect(Array.isArray(loc.adjacentLocations)).toBe(true);
    }
  });

  it("locations 的邻接图自洽：每个 adjacent 指向一个真实存在的 location", () => {
    const wc = loadWorldConfig();
    const ids = new Set(wc.locations.map((l) => l.id));
    for (const loc of wc.locations) {
      for (const adj of loc.adjacentLocations) {
        expect(ids.has(adj)).toBe(true);
      }
    }
  });

  it("worldSize 结构含正的宽高与网格", () => {
    const wc = loadWorldConfig();
    expect(wc.worldSize).toBeDefined();
    expect(wc.worldSize!.width).toBeGreaterThan(0);
    expect(wc.worldSize!.height).toBeGreaterThan(0);
    expect(wc.worldSize!.gridWidth).toBeGreaterThan(0);
    expect(wc.worldSize!.gridHeight).toBeGreaterThan(0);
  });

  it("loadSceneConfig 归一化出合法的场景配置", () => {
    const scene = loadSceneConfig();
    expect(["open", "closed"]).toContain(scene.sceneType);
    expect(scene.tickDurationMinutes).toBeGreaterThanOrEqual(1);
    expect(/^\d{2}:\d{2}$/.test(scene.startTime)).toBe(true);
    expect(scene.multiDay).toBeDefined();
  });
});
