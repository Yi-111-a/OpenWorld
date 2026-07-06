// test/create-grid-world-narrative.test.ts — WX-GEN-REQ-020
// 网格世界一键管线（链路 C）叙事层（势力/世界简介/主线任务大纲/个人目标）集成测试。
// 全程 --fake 离线确定性：WORLDGEN_FAKE=1，不发网络请求。

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

const REPO_ROOT = join(__dirname, "..");

const prevFake = process.env.WORLDGEN_FAKE;

beforeAll(() => {
  process.env.WORLDGEN_FAKE = "1";
});

afterAll(() => {
  if (prevFake === undefined) delete process.env.WORLDGEN_FAKE;
  else process.env.WORLDGEN_FAKE = prevFake;
});

async function buildGridWorld(opts: {
  prompt: string;
  gridCols: number;
  gridRows: number;
  worldId: string;
  runDirSuffix: string;
}) {
  const design = await import(pathToFileURL(join(REPO_ROOT, "generators/worldgen/design.mjs")).href);
  const build = await import(pathToFileURL(join(REPO_ROOT, "generators/worldgen/build-world.mjs")).href);
  const narrative = await import(pathToFileURL(join(REPO_ROOT, "generators/worldgen/narrative.mjs")).href);

  const runDir = join(REPO_ROOT, "output", "worldgen-runs", opts.runDirSuffix);
  await design.runDesign({
    userPrompt: opts.prompt,
    gridCols: opts.gridCols,
    gridRows: opts.gridRows,
    density: 1.5,
    outDir: runDir,
  });
  const built = await build.runBuild({ runDir, worldId: opts.worldId });
  const result = narrative.applyNarrativeLayer({ runDir, worldDir: built.worldDir });

  return { runDir, built, result, narrativeModule: narrative };
}

function cleanupWorld(runDir: string, worldDir: string) {
  rmSync(runDir, { recursive: true, force: true });
  rmSync(worldDir, { recursive: true, force: true });
}

describe("applyNarrativeLayer：2x2 网格世界产出丰富叙事内容", () => {
  let ctx: Awaited<ReturnType<typeof buildGridWorld>>;

  beforeAll(async () => {
    ctx = await buildGridWorld({
      prompt: "一个热闹的江南水乡小镇",
      gridCols: 2,
      gridRows: 2,
      worldId: "test-grid-narrative-2x2",
      runDirSuffix: "test-grid-narrative-2x2-run",
    });
  });

  afterAll(() => {
    cleanupWorld(ctx.runDir, ctx.built.worldDir);
  });

  it("config/world.json 的 metadata 含 factions（2-3 个）与非空 worldBlurb", () => {
    const worldJson = JSON.parse(
      readFileSync(join(ctx.built.worldDir, "config", "world.json"), "utf-8"),
    );
    expect(Array.isArray(worldJson.metadata.factions)).toBe(true);
    expect(worldJson.metadata.factions.length).toBeGreaterThanOrEqual(2);
    expect(worldJson.metadata.factions.length).toBeLessThanOrEqual(3);
    for (const f of worldJson.metadata.factions) {
      expect(f.id).toBeTruthy();
      expect(f.name).toBeTruthy();
      expect(f.stance).toBeTruthy();
      expect(f.description).toBeTruthy();
    }
    expect(typeof worldJson.metadata.worldBlurb).toBe("string");
    expect(worldJson.metadata.worldBlurb.length).toBeGreaterThan(0);
  });

  it("config/quests.json 的 mainQuestChain 有 3-5 段，giverId/targetId 全部指向 characters-index.json 里的真实 id（无悬空引用）", () => {
    const quests = JSON.parse(
      readFileSync(join(ctx.built.worldDir, "config", "quests.json"), "utf-8"),
    );
    expect(Array.isArray(quests.mainQuestChain)).toBe(true);
    expect(quests.mainQuestChain.length).toBeGreaterThanOrEqual(3);
    expect(quests.mainQuestChain.length).toBeLessThanOrEqual(5);

    const index = JSON.parse(
      readFileSync(
        join(ctx.built.worldDir, "config", "characters", "characters-index.json"),
        "utf-8",
      ),
    );
    const validIds = new Set(index.map((e: { id: string }) => e.id));

    // 这条断言正是会捕获"设计期占位 id 未重映射到最终 id"这一类 bug 的断言：
    // 若集成代码漏做重映射，giverId/targetId 会是 char_N 形式的设计期占位 id，
    // 而不会出现在 characters-index.json 的真实 id 集合里，下面的 expect 会失败。
    for (const stage of quests.mainQuestChain) {
      expect(validIds.has(stage.giverId)).toBe(true);
      expect(stage.giverId).not.toMatch(/^char_\d+$/);
      if (stage.targetId) {
        expect(validIds.has(stage.targetId)).toBe(true);
        expect(stage.targetId).not.toMatch(/^char_\d+$/);
      }
      expect(["fetch", "deliver", "talk"]).toContain(stage.type);
    }

    // prerequisiteQuestId 形成单向链：首段 null，其余段指向前一段 id。
    expect(quests.mainQuestChain[0].prerequisiteQuestId).toBeNull();
    for (let i = 1; i < quests.mainQuestChain.length; i++) {
      expect(quests.mainQuestChain[i].prerequisiteQuestId).toBe(quests.mainQuestChain[i - 1].id);
    }
  });

  it("每个角色 config 文件都有 personalGoal 字段，形状合法", () => {
    const charDir = join(ctx.built.worldDir, "config", "characters");
    const files = readdirSync(charDir).filter(
      (f) => f.endsWith(".json") && f !== "characters-index.json",
    );
    expect(files.length).toBeGreaterThan(0);
    const index = JSON.parse(readFileSync(join(charDir, "characters-index.json"), "utf-8"));
    const validIds = new Set(index.map((e: { id: string }) => e.id));

    for (const f of files) {
      const profile = JSON.parse(readFileSync(join(charDir, f), "utf-8"));
      expect(profile.personalGoal).toBeTruthy();
      expect(typeof profile.personalGoal.text).toBe("string");
      expect(profile.personalGoal.text.length).toBeGreaterThan(0);
      expect(["fetch", "deliver", "talk"]).toContain(profile.personalGoal.type);
      if (profile.personalGoal.targetId) {
        expect(validIds.has(profile.personalGoal.targetId)).toBe(true);
      }
      // 每个角色也应该被分到一个势力（faction）——2 个以上角色的世界必然有 faction 库。
      expect(profile.faction).toBeTruthy();
    }
  });

  it("applyNarrativeLayer 返回的小结与写盘内容一致", () => {
    expect(ctx.result.factionCount).toBeGreaterThanOrEqual(2);
    expect(ctx.result.mainQuestChainLength).toBeGreaterThanOrEqual(3);
    expect(ctx.result.personalGoalCount).toBeGreaterThan(0);
    expect(ctx.result.worldBlurb.length).toBeGreaterThan(0);
  });
});

describe("确定性：同 prompt+尺寸+density 两次生成 → factions/mainQuestChain/personalGoal 逐字段一致", () => {
  it("两次独立 runDesign+runBuild+applyNarrativeLayer 产出相同的叙事内容（角色/势力/主线/目标完全一致）", async () => {
    const runA = await buildGridWorld({
      prompt: "一个繁华的赛博朋克夜市",
      gridCols: 2,
      gridRows: 2,
      worldId: "test-grid-narrative-det-a",
      runDirSuffix: "test-grid-narrative-det-a-run",
    });
    const runB = await buildGridWorld({
      prompt: "一个繁华的赛博朋克夜市",
      gridCols: 2,
      gridRows: 2,
      worldId: "test-grid-narrative-det-b",
      runDirSuffix: "test-grid-narrative-det-b-run",
    });

    try {
      const worldA = JSON.parse(
        readFileSync(join(runA.built.worldDir, "config", "world.json"), "utf-8"),
      );
      const worldB = JSON.parse(
        readFileSync(join(runB.built.worldDir, "config", "world.json"), "utf-8"),
      );
      expect(worldA.metadata.factions).toEqual(worldB.metadata.factions);
      expect(worldA.metadata.worldBlurb).toEqual(worldB.metadata.worldBlurb);

      const questsA = JSON.parse(
        readFileSync(join(runA.built.worldDir, "config", "quests.json"), "utf-8"),
      );
      const questsB = JSON.parse(
        readFileSync(join(runB.built.worldDir, "config", "quests.json"), "utf-8"),
      );
      // giverId/targetId 均是 npc_<slug 或序号> 形式，两次生成角色名字相同（离线确定性设计层）
      // 因此重映射后的最终 id 也应相同，允许整个结构逐字段相等。
      expect(questsA).toEqual(questsB);

      const charDirA = join(runA.built.worldDir, "config", "characters");
      const charDirB = join(runB.built.worldDir, "config", "characters");
      const filesA = readdirSync(charDirA).filter((f) => f !== "characters-index.json").sort();
      const filesB = readdirSync(charDirB).filter((f) => f !== "characters-index.json").sort();
      expect(filesA).toEqual(filesB);
      for (const f of filesA) {
        const a = JSON.parse(readFileSync(join(charDirA, f), "utf-8"));
        const b = JSON.parse(readFileSync(join(charDirB, f), "utf-8"));
        expect(a.personalGoal).toEqual(b.personalGoal);
        expect(a.faction).toEqual(b.faction);
      }
    } finally {
      cleanupWorld(runA.runDir, runA.built.worldDir);
      cleanupWorld(runB.runDir, runB.built.worldDir);
    }
  });
});

describe("端到端：生成的网格世界叙事内容能通过服务端 config-loader + quest-seed 正常播种并可见/可接取", () => {
  it("mainQuestChain 经 config-loader#loadMainQuestChain 读出后，giverId/targetId 都能在 config-loader#loadCharacterProfiles 加载的真实角色档案里找到（无悬空引用，覆盖 config-loader 归一化这条独立路径）", async () => {
    const ctx = await buildGridWorld({
      prompt: "一个热闹的江南水乡小镇",
      gridCols: 2,
      gridRows: 2,
      worldId: "test-grid-narrative-e2e",
      runDirSuffix: "test-grid-narrative-e2e-run",
    });

    const serverDir = join(REPO_ROOT, "server");
    const prevCwd = process.cwd();
    try {
      process.chdir(serverDir);
      const configLoader = await import(
        pathToFileURL(join(serverDir, "src/utils/config-loader.ts")).href
      );
      const questCore = await import(pathToFileURL(join(serverDir, "src/core/quests.ts")).href);

      configLoader.setWorldDir(ctx.built.worldDir);

      const profiles = configLoader.loadCharacterProfiles();
      expect(profiles.length).toBeGreaterThan(0);

      const mainChain = configLoader.loadMainQuestChain();
      expect(mainChain).not.toBeNull();
      expect(mainChain!.length).toBeGreaterThanOrEqual(3);

      // 断言主线里的 giverId 都能在已加载的角色档案里找到（config-loader 视角的双重确认，
      // 独立于上面直接读 characters-index.json 的断言，覆盖"config-loader 归一化"这条路径）。
      const profileIds = new Set(profiles.map((p: { id: string }) => p.id));
      for (const stage of mainChain!) {
        expect(profileIds.has(stage.giverId)).toBe(true);
        if (stage.targetId) expect(profileIds.has(stage.targetId)).toBe(true);
      }

      // config-loader.ts#normalizeCharacterProfile 现在会读取角色档案 JSON 里的
      // `faction`/`personalGoal` 字段（CharacterProfile 类型早已声明这两个可选字段；本次一并
      // 补上了读取路径——config-loader.ts 不在本任务 forbidden 只读清单里，此文件是安全的、
      // 向后兼容的加法：旧世界/手写 fixture 没有这两个字段时归一化结果仍是 undefined，现状行为
      // 不变）。修复后 seedPersonalGoalQuests(characterManager.getAllProfiles(), ...) 在真实
      // 服务端启动路径下才能真正收到 personalGoal、播种出个人支线任务——这同样让
      // orchestrator/`npm run create` 单图管线写的 personalGoal/faction 生效，不只是本
      // grid-world 叙事层集成受益。
      for (const profile of profiles) {
        if ((profile as { faction?: unknown }).faction !== undefined) {
          expect(typeof (profile as { faction?: unknown }).faction).toBe("string");
        }
      }

      // 用 config-loader 归一化后的 profiles（而不是绕过它直接读磁盘 JSON）验证
      // personalGoal 任务派生行为——证明修复后的读取路径本身端到端可用。
      let personalGoalQuestCount = 0;
      for (const profile of profiles) {
        if (!(profile as { personalGoal?: unknown }).personalGoal) continue;
        const draft = questCore.derivePersonalGoalQuest(profile);
        expect(draft).not.toBeNull();
        expect(profileIds.has(draft!.giverId)).toBe(true);
        if (draft!.targetId) expect(profileIds.has(draft!.targetId)).toBe(true);
        personalGoalQuestCount++;
      }
      expect(personalGoalQuestCount).toBeGreaterThan(0);

      configLoader.reloadConfigs();
    } finally {
      process.chdir(prevCwd);
      cleanupWorld(ctx.runDir, ctx.built.worldDir);
    }
  });

  it("真正落库：主线任务 + 个人目标任务经 bootstrapOfflineWorld 播种进 quests 表，同图 NPC 可见/可接", async () => {
    const ctx = await buildGridWorld({
      prompt: "一个安静的边境哨站小镇",
      gridCols: 2,
      gridRows: 2,
      worldId: "test-grid-narrative-dbseed",
      runDirSuffix: "test-grid-narrative-dbseed-run",
    });

    try {
      const quests = JSON.parse(
        readFileSync(join(ctx.built.worldDir, "config", "quests.json"), "utf-8"),
      );
      expect(quests.mainQuestChain.length).toBeGreaterThanOrEqual(2);
      const stage0 = quests.mainQuestChain[0];
      const stage1 = quests.mainQuestChain[1];

      const index = JSON.parse(
        readFileSync(
          join(ctx.built.worldDir, "config", "characters", "characters-index.json"),
          "utf-8",
        ),
      );
      const viewerId = index.find((c: { id: string }) => c.id !== stage0.giverId)?.id;
      expect(viewerId).toBeTruthy();

      const world = await bootstrapOfflineWorld({ worldDir: ctx.built.worldDir });
      try {
        const appContextUrl = new URL("../server/src/services/app-context.js", import.meta.url).href;
        const questServiceUrl = new URL("../server/src/services/quest-service.js", import.meta.url).href;
        const questStoreUrl = new URL("../server/src/store/quest-store.js", import.meta.url).href;
        const configLoaderUrl = new URL("../server/src/utils/config-loader.js", import.meta.url).href;
        const questSeedUrl = new URL("../server/src/services/quest-seed.js", import.meta.url).href;
        const { appContext } = await import(appContextUrl);
        const { listVisibleQuests, acceptQuest } = await import(questServiceUrl);
        const questStore = await import(questStoreUrl);
        const { loadMainQuestChain } = await import(configLoaderUrl);
        const { seedMainQuestChain, seedPersonalGoalQuests } = await import(questSeedUrl);

        appContext.worldManager = world.worldManager;
        appContext.characterManager = world.characterManager;

        // 主线：与生产代码调用序一致（loadMainQuestChain → seedMainQuestChain），真正落库。
        const seeded = seedMainQuestChain(loadMainQuestChain(), world.worldManager.getCurrentTime());
        expect(seeded).toBe(quests.mainQuestChain.length);
        expect(questStore.getQuest(stage0.id)).toBeTruthy();
        expect(questStore.getQuest(stage1.id)?.prerequisiteQuestId).toBe(stage0.id);

        // 个人目标支线：与生产代码调用序一致（characterManager.getAllProfiles() → seedPersonalGoalQuests），
        // 真正验证 config-loader 的读取修复端到端生效——修复前这里恒播种 0 条。
        const allProfiles = world.characterManager.getAllProfiles();
        const personalSeeded = seedPersonalGoalQuests(allProfiles, world.worldManager.getCurrentTime());
        expect(personalSeeded).toBeGreaterThan(0);

        // 强制相关角色同图（同一非 null mapId），验证 sameMap() 在网格世界（角色天然带非 null
        // mapId，与单图世界 null===null 场景互补）上同样把"mapId 相同"判定为同图。
        // stage1 的 giverId 也必须同图，否则 acceptQuest(viewerId, stage1.id) 会先被
        // sameMap() 判成 cross_map，测不到我们真正要验证的 prerequisite_unmet 分支。
        const giverIds = Array.from(new Set([stage0.giverId, stage1.giverId, viewerId]));
        const placeholders = giverIds.map(() => "?").join(", ");
        world.modules.db
          .getDb()
          .prepare(`UPDATE character_states SET map_id = 'shared_map' WHERE character_id IN (${placeholders})`)
          .run(...giverIds);

        const visible = listVisibleQuests(viewerId);
        expect(visible.find((q: { id: string }) => q.id === stage0.id)).toBeTruthy();
        expect(visible.find((q: { id: string }) => q.id === stage1.id)).toBeUndefined();

        const acceptFirst = acceptQuest(viewerId, stage0.id);
        expect(acceptFirst.ok).toBe(true);
        const rejectSecond = acceptQuest(viewerId, stage1.id);
        expect(rejectSecond).toEqual({
          ok: false,
          code: "prerequisite_unmet",
          message: "前置委托尚未完成",
        });
      } finally {
        world.teardown();
      }
    } finally {
      cleanupWorld(ctx.runDir, ctx.built.worldDir);
    }
  });
});
