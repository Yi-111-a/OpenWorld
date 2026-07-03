// test/relationship-seed.test.ts
// WX-REL-REQ-004 / WX-REL-AC-004 — 出生关系种子加载（<worldDir>/config/relationships.json）。

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initDatabase, closeDb } from "../server/src/store/db.js";
import {
  seedFromWorldConfig,
  getRelationship,
  bumpRelationship,
  loadRelationshipSeed,
} from "../server/src/store/relationship-store.js";

let dbPath: string;
let worldDir: string;

beforeEach(() => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wx-rel-seed-"));
  worldDir = root;
  dbPath = path.join(root, "state.db");
  initDatabase(dbPath);
});

afterEach(() => {
  closeDb();
  try {
    fs.rmSync(worldDir, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
});

function writeSeedFile(entries: unknown): void {
  const configDir = path.join(worldDir, "config");
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, "relationships.json"), JSON.stringify(entries), "utf-8");
}

const SAMPLE_ENTRIES = [
  { fromId: "npc_3", toId: "npc_4", label: "superior", fixed: true, affinity: 20, familiarity: 40 },
  { fromId: "npc_4", toId: "npc_3", label: "subordinate", fixed: true, affinity: 20, familiarity: 40 },
  { fromId: "npc_6", toId: "npc_3", label: "熟人", fixed: false, affinity: 10, familiarity: 15 },
  { fromId: "npc_3", toId: "npc_6", label: "熟人", fixed: false, affinity: 10, familiarity: 15 },
  { fromId: "npc_1", toId: "npc_5", label: "熟人", fixed: false, affinity: 10, familiarity: 15 },
  { fromId: "npc_5", toId: "npc_1", label: "熟人", fixed: false, affinity: 10, familiarity: 15 },
];

describe("seedFromWorldConfig — 加载与写入", () => {
  it("给定 6 条示例记录 → 播种后全部存在，labelIsFixed/label/数值符合文件", () => {
    writeSeedFile(SAMPLE_ENTRIES);
    const written = seedFromWorldConfig(worldDir);
    expect(written).toBe(6);

    const superior = getRelationship("npc_3", "npc_4");
    expect(superior).toMatchObject({ label: "superior", labelIsFixed: true, affinity: 20, familiarity: 40 });

    const subordinate = getRelationship("npc_4", "npc_3");
    expect(subordinate).toMatchObject({ label: "subordinate", labelIsFixed: true, affinity: 20, familiarity: 40 });

    const acquaint1 = getRelationship("npc_6", "npc_3");
    expect(acquaint1).toMatchObject({ label: "熟人", labelIsFixed: false, affinity: 10, familiarity: 15 });

    const acquaint2 = getRelationship("npc_1", "npc_5");
    expect(acquaint2).toMatchObject({ label: "熟人", labelIsFixed: false, affinity: 10, familiarity: 15 });
  });

  it("缺文件 → 返回 0，零行写入，不抛", () => {
    expect(() => seedFromWorldConfig(worldDir)).not.toThrow();
    const written = seedFromWorldConfig(worldDir);
    expect(written).toBe(0);
    expect(getRelationship("npc_1", "npc_5").affinity).toBe(0);
  });

  it("worldDir 为 null/undefined → 返回 0，不抛", () => {
    expect(seedFromWorldConfig(null)).toBe(0);
    expect(seedFromWorldConfig(undefined)).toBe(0);
  });

  it("解析失败（非法 JSON）→ 空数组，不抛", () => {
    const configDir = path.join(worldDir, "config");
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(path.join(configDir, "relationships.json"), "{not valid json", "utf-8");
    expect(() => seedFromWorldConfig(worldDir)).not.toThrow();
    expect(loadRelationshipSeed(worldDir)).toEqual([]);
  });

  it("幂等：已手动累积过的对，再次播种不覆盖运行期数值", () => {
    writeSeedFile(SAMPLE_ENTRIES);
    seedFromWorldConfig(worldDir);

    // 运行期累积把 npc_6->npc_3 好感推到 50。
    bumpRelationship({ fromId: "npc_6", toId: "npc_3", affinityDelta: 40, familiarityDelta: 0 });
    expect(getRelationship("npc_6", "npc_3").affinity).toBe(50);

    // 再次播种（同一文件含该对）不应把它重置回种子值 10。
    seedFromWorldConfig(worldDir);
    expect(getRelationship("npc_6", "npc_3").affinity).toBe(50);
  });
});

describe("structure-play 世界种子文件", () => {
  it("内容与 spec §2 描述一致（陈叔/阿海/铁锤/老周/苏姐）", () => {
    const worldRoot = path.resolve(__dirname, "..", "output", "worlds", "structure-play");
    const entries = loadRelationshipSeed(worldRoot);
    expect(entries.length).toBeGreaterThanOrEqual(6);

    const superior = entries.find((e) => e.fromId === "npc_3" && e.toId === "npc_4");
    expect(superior).toMatchObject({ label: "superior", fixed: true });

    const subordinate = entries.find((e) => e.fromId === "npc_4" && e.toId === "npc_3");
    expect(subordinate).toMatchObject({ label: "subordinate", fixed: true });

    const tieAndChen = entries.find((e) => e.fromId === "npc_6" && e.toId === "npc_3");
    expect(tieAndChen).toMatchObject({ label: "熟人", fixed: false });

    const zhouAndSu = entries.find((e) => e.fromId === "npc_1" && e.toId === "npc_5");
    expect(zhouAndSu).toMatchObject({ label: "熟人", fixed: false });
  });
});
