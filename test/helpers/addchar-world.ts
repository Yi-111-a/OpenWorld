// test/helpers/addchar-world.ts
// WX-ADDCHAR-REQ-002/003（spec/032）—— 运行时新增角色测试专用的临时世界目录。
//
// 与 test/fixtures/baseline-world 不同（那个 fixture 没有 mainAreaPoints 图，角色靠
// anchor 落位，不适合断言"出生点不与既有角色重合"），本 helper 造一个有 6 个互连
// mainAreaPoint 的单图世界 + 3 个 startPosition="main_area" 的角色 + `config/world.json`
// 的 `metadata.factions`（供 character-expand.ts / POST /api/characters 读取），
// 且是真实磁盘上的临时目录（可断言 writeCharacterProfile 的真实文件写入）。
// 调用方负责 `fs.rmSync(dir, { recursive: true, force: true })` 清理。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface AddCharWorldCharacterSpec {
  id: string;
  name: string;
  role: string;
}

export interface AddCharWorldOpts {
  characters?: AddCharWorldCharacterSpec[];
}

const DEFAULT_CHARACTERS: AddCharWorldCharacterSpec[] = [
  { id: "char_a", name: "阿福", role: "茶博士" },
  { id: "char_b", name: "阿贵", role: "更夫" },
  { id: "char_c", name: "阿禄", role: "船工" },
];

// 6 点全连通（>= MIN_PREFERRED_MAIN_AREA_COMPONENT_SIZE=6，ratio=1），无 worldSize/tmj，
// 因此 world-manager.ts 的 getSpawnCandidateMainAreaPoints 直接返回全部点，
// getSpreadMainAreaPointId 的"避让已占用点"分支可正常生效。
const MAIN_AREA_POINTS = [
  { id: "point_0", name: "point_0", x: 100, y: 100, adjacentPointIds: ["point_1", "point_3"] },
  { id: "point_1", name: "point_1", x: 200, y: 100, adjacentPointIds: ["point_0", "point_2", "point_4"] },
  { id: "point_2", name: "point_2", x: 300, y: 100, adjacentPointIds: ["point_1", "point_5"] },
  { id: "point_3", name: "point_3", x: 100, y: 200, adjacentPointIds: ["point_0", "point_4"] },
  { id: "point_4", name: "point_4", x: 200, y: 200, adjacentPointIds: ["point_1", "point_3", "point_5"] },
  { id: "point_5", name: "point_5", x: 300, y: 200, adjacentPointIds: ["point_2", "point_4"] },
];

/** Create the temp world dir; returns its absolute path. Caller removes it (rmSync recursive). */
export function createAddCharWorldDir(opts: AddCharWorldOpts = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-addchar-world-"));
  const cfgDir = path.join(dir, "config");
  const charDir = path.join(cfgDir, "characters");
  fs.mkdirSync(charDir, { recursive: true });

  const world = {
    worldName: "测试镇",
    worldDescription: "一个用于运行时新增角色测试的小镇。",
    worldSocialContext: "邻里之间彼此熟识，偶有摩擦但整体和睦。",
    contentLanguage: "zh",
    scene: { sceneType: "closed", startTime: "08:00", tickDurationMinutes: 15 },
    worldActions: [],
    locations: [],
    mainAreaPoints: MAIN_AREA_POINTS,
    metadata: {
      worldName: "测试镇",
      worldDescription: "一个用于运行时新增角色测试的小镇。",
      worldSocialContext: "邻里之间彼此熟识，偶有摩擦但整体和睦。",
      factions: [
        { id: "faction_merchants", name: "商会", stance: "中立", description: "镇上做买卖的人。" },
        { id: "faction_watch", name: "巡夜队", stance: "秩序", description: "维持镇上治安。" },
      ],
      worldBlurb: "一个依水而建、商旅往来的小镇。",
    },
  };
  fs.writeFileSync(path.join(cfgDir, "world.json"), JSON.stringify(world, null, 2), "utf-8");

  const characters = opts.characters ?? DEFAULT_CHARACTERS;
  const index: { id: string; name: string; mapId: string | null }[] = [];
  for (const c of characters) {
    const profile = {
      id: c.id,
      name: c.name,
      role: c.role,
      nickname: c.name,
      startPosition: "main_area",
      backstory: `${c.name}是镇上的${c.role}。`,
      coreMotivation: "过好平常日子",
      coreValues: ["本分"],
      speakingStyle: "朴实",
      fears: [],
      preferredLocations: [],
      preferredActivities: [],
      socialStyle: "extrovert",
      extraversionLevel: 0.6,
      intuitionLevel: 0.5,
      skills: [],
      writeDiary: false,
      fourthWallCandidate: false,
      tags: [],
      initialMemories: [],
    };
    fs.writeFileSync(path.join(charDir, `${c.id}.json`), JSON.stringify(profile, null, 2), "utf-8");
    index.push({ id: c.id, name: c.name, mapId: null });
  }
  fs.writeFileSync(
    path.join(charDir, "characters-index.json"),
    JSON.stringify(index, null, 2),
    "utf-8",
  );

  return dir;
}
