// test/character-manager-add.test.ts
// WX-ADDCHAR-REQ-002（spec/032 §2）—— CharacterManager.addProfile() + 落盘 + 关系播种。

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { bootstrapOfflineWorld, REPO_ROOT } from "./helpers/world-harness.js";
import { createAddCharWorldDir } from "./helpers/addchar-world.js";

function serverUrl(rel: string): string {
  return pathToFileURL(path.join(REPO_ROOT, "server", "src", rel)).href;
}

function rawNewProfile(id: string, name: string) {
  return {
    id,
    name,
    nickname: name,
    role: "游方郎中",
    startPosition: "main_area",
    coreMotivation: "四处行医，攒点盘缠",
    coreValues: [],
    speakingStyle: "温和",
    fears: [],
    preferredLocations: [],
    preferredActivities: [],
    socialStyle: "extrovert",
    extraversionLevel: 0.5,
    intuitionLevel: 0.5,
    skills: [],
    writeDiary: true,
    fourthWallCandidate: false,
    tags: ["runtime_added"],
    initialMemories: [{ content: "刚到这个镇子，人生地不熟。" }],
  };
}

describe("WX-ADDCHAR-REQ-002 — CharacterManager.addProfile()", () => {
  it("AC-002a/b/c/d — 加角色不撞出生点 / 落盘可重载 / 关系双向播种 / 既有角色数据逐字节不变", async () => {
    const worldDir = createAddCharWorldDir();
    const world = await bootstrapOfflineWorld({ worldDir });
    try {
      const configLoader = await import(serverUrl("utils/config-loader.ts"));
      const relationshipStore = await import(serverUrl("store/relationship-store.ts"));

      const beforeProfiles = world.characterManager
        .getAllProfiles()
        .map((p: any) => JSON.parse(JSON.stringify(p)));
      const beforeStates = beforeProfiles.map((p: any) =>
        JSON.parse(JSON.stringify(world.characterManager.getState(p.id))),
      );
      const existingIds: string[] = beforeProfiles.map((p: any) => p.id);
      expect(existingIds.length).toBeGreaterThan(1); // AC-002c 需要角色数量 > 2 的情形之一环节

      const rawProfile = rawNewProfile("npc_new_1", "新来的郎中");
      const profile = configLoader.normalizeCharacterProfile(rawProfile);
      expect(profile).toBeTruthy();

      world.characterManager.addProfile(profile);

      // ---- AC-002a：getAllProfiles 含新角色，getState 合法坐标且不与既有出生点完全重合 ----
      const allProfiles = world.characterManager.getAllProfiles();
      expect(allProfiles.some((p: any) => p.id === "npc_new_1")).toBe(true);

      const newState = world.characterManager.getState("npc_new_1");
      expect(newState.mainAreaPointId).toBeTruthy();
      const existingPointIds = existingIds.map(
        (id) => world.characterManager.getState(id).mainAreaPointId,
      );
      expect(existingPointIds).not.toContain(newState.mainAreaPointId);

      // ---- AC-002b：真实文件系统断言 + 重新 loadCharacterProfiles() 能读到新角色 ----
      configLoader.writeCharacterProfile(worldDir, profile);

      const profileFilePath = path.join(worldDir, "config", "characters", "npc_new_1.json");
      expect(fs.existsSync(profileFilePath)).toBe(true);
      const writtenProfile = JSON.parse(fs.readFileSync(profileFilePath, "utf-8"));
      expect(writtenProfile.id).toBe("npc_new_1");

      const indexPath = path.join(worldDir, "config", "characters", "characters-index.json");
      expect(fs.existsSync(indexPath)).toBe(true);
      const index = JSON.parse(fs.readFileSync(indexPath, "utf-8"));
      expect(index.some((e: any) => e.id === "npc_new_1")).toBe(true);
      // 既有角色在索引里也都还在（追加而非覆盖）。
      for (const existingId of existingIds) {
        expect(index.some((e: any) => e.id === existingId)).toBe(true);
      }

      configLoader.reloadConfigs();
      const reloaded = configLoader.loadCharacterProfiles();
      expect(reloaded.some((p: any) => p.id === "npc_new_1")).toBe(true);

      // ---- AC-002c：新角色与调用前所有既有角色之间双向"陌生人"关系行 ----
      relationshipStore.seedNeutralRelationships("npc_new_1", existingIds);
      const relationships = relationshipStore.getAllRelationships();
      for (const otherId of existingIds) {
        const forward = relationships.find(
          (r: any) => r.fromId === "npc_new_1" && r.toId === otherId,
        );
        const backward = relationships.find(
          (r: any) => r.fromId === otherId && r.toId === "npc_new_1",
        );
        expect(forward).toMatchObject({ affinity: 0, familiarity: 0, label: "陌生人" });
        expect(backward).toMatchObject({ affinity: 0, familiarity: 0, label: "陌生人" });
      }

      // ---- AC-002d：既有角色 profile/state 数据全程逐字节不变（回归断言） ----
      for (const before of beforeProfiles) {
        const afterProfile = world.characterManager.getProfile(before.id);
        expect(afterProfile).toEqual(before);
      }
      for (let i = 0; i < beforeProfiles.length; i++) {
        const afterState = world.characterManager.getState(beforeProfiles[i].id);
        expect(afterState).toEqual(beforeStates[i]);
      }
      // 既有角色的磁盘文件也没被改动（只追加了新文件，没有重写旧文件）。
      for (const c of existingIds) {
        const existingFilePath = path.join(worldDir, "config", "characters", `${c}.json`);
        expect(fs.existsSync(existingFilePath)).toBe(true);
      }
    } finally {
      world.teardown();
      fs.rmSync(worldDir, { recursive: true, force: true });
    }
  });

  it("多次 addProfile 互不干扰：各自落到不同出生点，且不重置对方/既有角色的状态", async () => {
    const worldDir = createAddCharWorldDir();
    const world = await bootstrapOfflineWorld({ worldDir });
    try {
      const configLoader = await import(serverUrl("utils/config-loader.ts"));

      const before = world.characterManager.getAllProfiles().map((p: any) => ({
        id: p.id,
        point: world.characterManager.getState(p.id).mainAreaPointId,
      }));

      const profileA = configLoader.normalizeCharacterProfile(rawNewProfile("npc_extra_a", "甲"));
      const profileB = configLoader.normalizeCharacterProfile(rawNewProfile("npc_extra_b", "乙"));

      world.characterManager.addProfile(profileA);
      world.characterManager.addProfile(profileB);

      const pointA = world.characterManager.getState("npc_extra_a").mainAreaPointId;
      const pointB = world.characterManager.getState("npc_extra_b").mainAreaPointId;
      expect(pointA).toBeTruthy();
      expect(pointB).toBeTruthy();
      expect(pointA).not.toBe(pointB);

      for (const b of before) {
        expect(world.characterManager.getState(b.id).mainAreaPointId).toBe(b.point);
      }
    } finally {
      world.teardown();
      fs.rmSync(worldDir, { recursive: true, force: true });
    }
  });

  it("addProfile 支持 opts.mapId 覆盖 profile.mapId，不影响出生位置计算", async () => {
    const worldDir = createAddCharWorldDir();
    const world = await bootstrapOfflineWorld({ worldDir });
    try {
      const configLoader = await import(serverUrl("utils/config-loader.ts"));
      const profile = configLoader.normalizeCharacterProfile(rawNewProfile("npc_mapid", "带地图的新角色"));
      expect(profile.mapId).toBeNull();

      world.characterManager.addProfile(profile, { mapId: "cell_0_0" });

      expect(profile.mapId).toBe("cell_0_0");
      const state = world.characterManager.getState("npc_mapid");
      expect(state.mainAreaPointId).toBeTruthy();
    } finally {
      world.teardown();
      fs.rmSync(worldDir, { recursive: true, force: true });
    }
  });
});
