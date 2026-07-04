// test/persona-card-merge.test.ts
// WX-FLAVOR-REQ-002 / WX-FLAVOR-AC-002 — <worldDir>/config/personas.json 的加载与合并。
//
// 覆盖：
//  - personas.json 不存在 → speakingStyle 走原有优先级，逐字节不变（回归）。
//  - personas.json 存在且含该 NPC → speakingStyle 取自 personaCard，档案原字段被忽略；
//    profile.personaCard 保留完整卡片供 prompt 组装读取 catchphrases/concerns/cyberpunkTraits。
//  - personas.json 存在但不含某 NPC → 该 NPC 走档案原字段（混合场景不报错、不误合并）。
//  - personas.json 损坏（非法 JSON）→ 视为无文件，不抛。

import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  setWorldDir,
  loadCharacterProfiles,
  reloadConfigs,
} from "../server/src/utils/config-loader.js";

function makeTempWorldDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-persona-test-"));
  fs.mkdirSync(path.join(dir, "config", "characters"), { recursive: true });
  return dir;
}

function writeCharacter(worldDir: string, id: string, data: Record<string, unknown>): void {
  fs.writeFileSync(
    path.join(worldDir, "config", "characters", `${id}.json`),
    JSON.stringify({ id, name: id, ...data }, null, 2),
  );
}

function writePersonas(worldDir: string, personas: Record<string, unknown>): void {
  fs.writeFileSync(
    path.join(worldDir, "config", "personas.json"),
    JSON.stringify(personas, null, 2),
  );
}

describe("personas.json 加载与合并 (WX-FLAVOR-AC-002)", () => {
  let cleanupDir: string | null = null;

  afterEach(() => {
    reloadConfigs();
    if (cleanupDir) {
      fs.rmSync(cleanupDir, { recursive: true, force: true });
      cleanupDir = null;
    }
  });

  it("personas.json 不存在 → speakingStyle 走原有优先级（回归，字节不变）", () => {
    const dir = makeTempWorldDir();
    cleanupDir = dir;
    writeCharacter(dir, "npc_x", { role: "酒保", personality: "见人说人话" });

    setWorldDir(dir);
    const profiles = loadCharacterProfiles();
    const npcX = profiles.find((p) => p.id === "npc_x")!;

    expect(npcX.speakingStyle).toBe("见人说人话");
    expect(npcX.personaCard).toBeUndefined();
  });

  it("personas.json 存在且含该 NPC → speakingStyle 取自 personaCard，档案字段被忽略", () => {
    const dir = makeTempWorldDir();
    cleanupDir = dir;
    writeCharacter(dir, "npc_x", { role: "酒保", personality: "见人说人话" });
    writePersonas(dir, {
      npc_x: {
        speakingStyle: "话不多，句句带机锋，习惯用行话报价",
        catchphrases: ["先说好，信息不是白给的", "钱到位，嘴就开"],
        concerns: ["黑市查得严", "常客欠账没还"],
        cyberpunkTraits: "义体改装酒保，靠情报和酒水两头做生意",
      },
    });

    setWorldDir(dir);
    const profiles = loadCharacterProfiles();
    const npcX = profiles.find((p) => p.id === "npc_x")!;

    expect(npcX.speakingStyle).toBe("话不多，句句带机锋，习惯用行话报价");
    expect(npcX.personaCard).toBeDefined();
    expect(npcX.personaCard!.catchphrases).toEqual([
      "先说好，信息不是白给的",
      "钱到位，嘴就开",
    ]);
    expect(npcX.personaCard!.concerns).toEqual(["黑市查得严", "常客欠账没还"]);
    expect(npcX.personaCard!.cyberpunkTraits).toBe(
      "义体改装酒保，靠情报和酒水两头做生意",
    );
  });

  it("personas.json 存在但不含某 NPC → 该 NPC 走档案原字段（混合场景不报错）", () => {
    const dir = makeTempWorldDir();
    cleanupDir = dir;
    writeCharacter(dir, "npc_with_card", { role: "技师", personality: "急性子" });
    writeCharacter(dir, "npc_without_card", { role: "船工", personality: "话少" });
    writePersonas(dir, {
      npc_with_card: { speakingStyle: "语速快，喜欢用术语，容易不耐烦" },
    });

    setWorldDir(dir);
    const profiles = loadCharacterProfiles();
    const withCard = profiles.find((p) => p.id === "npc_with_card")!;
    const withoutCard = profiles.find((p) => p.id === "npc_without_card")!;

    expect(withCard.speakingStyle).toBe("语速快，喜欢用术语，容易不耐烦");
    expect(withCard.personaCard).toBeDefined();

    expect(withoutCard.speakingStyle).toBe("话少");
    expect(withoutCard.personaCard).toBeUndefined();
  });

  it("personas.json 是损坏的 JSON → 视为无文件，不抛，speakingStyle 走原有优先级", () => {
    const dir = makeTempWorldDir();
    cleanupDir = dir;
    writeCharacter(dir, "npc_x", { role: "酒保", personality: "见人说人话" });
    fs.writeFileSync(
      path.join(dir, "config", "personas.json"),
      "{ this is not valid json ][",
    );

    setWorldDir(dir);
    expect(() => loadCharacterProfiles()).not.toThrow();
    const profiles = loadCharacterProfiles();
    const npcX = profiles.find((p) => p.id === "npc_x")!;
    expect(npcX.speakingStyle).toBe("见人说人话");
    expect(npcX.personaCard).toBeUndefined();
  });

  it("personas.json 条目全字段为空/空数组 → 视为该 NPC 无卡（不产生空壳 personaCard）", () => {
    const dir = makeTempWorldDir();
    cleanupDir = dir;
    writeCharacter(dir, "npc_x", { role: "酒保", personality: "见人说人话" });
    writePersonas(dir, { npc_x: { speakingStyle: "", catchphrases: [], concerns: [] } });

    setWorldDir(dir);
    const profiles = loadCharacterProfiles();
    const npcX = profiles.find((p) => p.id === "npc_x")!;
    expect(npcX.speakingStyle).toBe("见人说人话");
    expect(npcX.personaCard).toBeUndefined();
  });
});
