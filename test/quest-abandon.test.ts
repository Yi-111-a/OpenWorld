import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initDatabase, closeDb, getDb } from "../server/src/store/db.js";
import { reloadConfigs } from "../server/src/utils/config-loader.js";
import {
  __resetControlColumnCacheForTests,
  clearAllControlled,
  setControlledBy,
} from "../server/src/store/character-state-store.js";
import * as memoryStore from "../server/src/store/memory-store.js";
import * as questStore from "../server/src/store/quest-store.js";
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { appContext } from "../server/src/services/app-context.js";
import { seedEconomy } from "../server/src/services/economy-seed.js";
import { seedQuests } from "../server/src/services/quest-seed.js";
import { stepAiQuests } from "../server/src/services/quest-ai.js";
import { resolveAiQuestAbandon } from "../server/src/core/quests.js";
import { designMultiMapWorld } from "../orchestrator/src/multi-map-designer.mjs";
import { writeMultiMapWorld } from "../generators/map/src/multi-map-runner.mjs";

// WX-QUEST-REQ-008 / AC-QUEST-008 — AI 已接任务 ≥2 游戏日未完成 → 放弃回 offered + quest_abandoned 事件（复现测试先行）。

let worldDir: string;
const GIVER = "npc_main_street_1"; // deliver 任务委托人（同图）
const AI = "npc_main_street_0"; // 非被控 AI 受托人
const TARGET = "npc_main_street_2"; // deliver 目标角色
let qid = "";

function buildRuntime() {
  __resetControlColumnCacheForTests();
  questStore.__resetAcceptedColumnCacheForTests();
  reloadConfigs();
  const wm = new WorldManager();
  wm.initialize(worldDir);
  const cm = new CharacterManager(wm);
  cm.initialize();
  seedEconomy(cm.getAllProfiles(), worldDir);
  appContext.worldManager = wm;
  appContext.characterManager = cm;
}

beforeAll(async () => {
  worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-questabandon-"));
  const design = await designMultiMapWorld("宋朝汴京：主街连衙门");
  await writeMultiMapWorld(design, worldDir);
  initDatabase(path.join(worldDir, "state.db"));
  buildRuntime();
  clearAllControlled(); // 全部为 AI（无被控）

  const time = appContext.worldManager.getCurrentTime();
  // 给委托人注入 deliver 信号记忆 → seedQuests 派生一个 deliver 任务（AI 无法主动趋近目标 → 接了完不成）。
  appContext.characterManager.memoryManager.addMemory({
    characterId: GIVER,
    type: "experience",
    content: "想把一封家书送给远房亲戚。",
    gameTime: time,
    importance: 8,
    emotionalValence: 0,
    emotionalIntensity: 2,
    relatedObjects: ["家书"],
    relatedCharacters: [TARGET],
    relatedLocation: "main_area",
    tags: ["deliver"],
  });
  seedQuests({
    npcs: appContext.characterManager.getAllProfiles().map((p) => ({ id: p.id, name: p.name })),
    getMemories: (id) => memoryStore.getMemoriesByCharacter(id),
    gameTime: time,
  });
  qid = questStore.listQuestsByGivers([GIVER]).find((q) => q.type === "deliver")?.id ?? "";
});

afterAll(() => {
  closeDb();
  try { fs.rmSync(worldDir, { recursive: true, force: true }); } catch { /* best effort */ }
});

describe("resolveAiQuestAbandon（纯规则）", () => {
  it("acceptedDay=null → 不超时；差 <2 日不放弃；差 ≥2 日放弃", () => {
    expect(resolveAiQuestAbandon(null, 100)).toBe(false); // 旧行 NULL → 永不超时
    expect(resolveAiQuestAbandon(1, 1)).toBe(false); // 同日
    expect(resolveAiQuestAbandon(1, 2)).toBe(false); // 差 1 日
    expect(resolveAiQuestAbandon(1, 3)).toBe(true); // 差 2 日 → 放弃
    expect(resolveAiQuestAbandon(5, 8)).toBe(true); // 差 3 日 → 放弃
  });
});

describe("AC-QUEST-008 AI 超时放弃", () => {
  it("①未满 2 游戏日不放弃（接取当日 + 推进 1 日均保持 accepted）", () => {
    expect(qid).toMatch(/^quest_/);
    // AI 接取该 deliver 任务。
    const r0 = stepAiQuests([AI], 4);
    expect(r0.accepted).toContain(qid);
    const p0 = questStore.getProgress(qid, AI);
    expect(p0?.status).toBe("accepted");
    const acceptedDay = p0?.acceptedDay ?? -1;
    expect(acceptedDay).toBeGreaterThanOrEqual(1);

    // 同日再 step → 不放弃、不完成（deliver 条件未满足）。
    const rSame = stepAiQuests([AI], 4);
    expect(rSame.abandoned).not.toContain(qid);
    expect(questStore.getProgress(qid, AI)?.status).toBe("accepted");

    // 推进 1 游戏日（差 1 日 < 2）→ 仍不放弃。
    const t1 = appContext.worldManager.getCurrentTime();
    appContext.worldManager.setTime({ day: acceptedDay + 1, tick: t1.tick });
    const r1 = stepAiQuests([AI], 4);
    expect(r1.abandoned).not.toContain(qid);
    expect(questStore.getProgress(qid, AI)?.status).toBe("accepted");
  });

  it("②推进到 ≥2 游戏日 → 放弃回 offered + quest_abandoned 事件落库（data 含 questId/receiverId）", () => {
    const acceptedDay = questStore.getProgress(qid, AI)?.acceptedDay ?? 1;
    const t = appContext.worldManager.getCurrentTime();
    appContext.worldManager.setTime({ day: acceptedDay + 2, tick: t.tick });

    const r = stepAiQuests([AI], 4);
    expect(r.abandoned).toContain(qid);

    const p = questStore.getProgress(qid, AI);
    expect(p?.status).toBe("offered"); // 回 offered
    expect(p?.acceptedDay).toBeNull(); // 接取时刻已清空

    const ev = getDb()
      .prepare(`SELECT * FROM events WHERE type='quest_abandoned' AND actor_id=?`)
      .get(AI) as { target_id: string; data: string } | undefined;
    expect(ev).toBeTruthy();
    expect(ev?.target_id).toBe(GIVER);
    const data = JSON.parse(ev?.data ?? "{}");
    expect(data.questId).toBe(qid);
    expect(data.receiverId).toBe(AI);
  });

  it("③重启后（重开 DB + 重建运行时）状态回退与事件均恢复", () => {
    const dayBefore = appContext.worldManager.getCurrentTime().day;
    closeDb();
    initDatabase(path.join(worldDir, "state.db"));
    buildRuntime();
    // 时间随全局状态恢复。
    expect(appContext.worldManager.getCurrentTime().day).toBe(dayBefore);
    // 放弃后的 offered 状态持久化恢复。
    expect(questStore.getProgress(qid, AI)?.status).toBe("offered");
    // quest_abandoned 事件持久化恢复。
    const ev = getDb()
      .prepare(`SELECT COUNT(*) AS n FROM events WHERE type='quest_abandoned' AND actor_id=?`)
      .get(AI) as { n: number };
    expect(ev.n).toBeGreaterThanOrEqual(1);
  });

  it("④被控角色不自动放弃（重新接取 + 推进 ≥2 日 + 被控 → 保持 accepted）", () => {
    clearAllControlled();
    // AI 再次接取（上例已回 offered）。
    const rAcc = stepAiQuests([AI], 4);
    expect(rAcc.accepted).toContain(qid);
    const acceptedDay = questStore.getProgress(qid, AI)?.acceptedDay ?? 1;

    // 标记被控 + 推进 ≥2 日。
    setControlledBy(AI, "player");
    const t = appContext.worldManager.getCurrentTime();
    appContext.worldManager.setTime({ day: acceptedDay + 3, tick: t.tick });

    const r = stepAiQuests([AI], 4);
    expect(r.abandoned).not.toContain(qid);
    expect(questStore.getProgress(qid, AI)?.status).toBe("accepted"); // 被控 → 不自动放弃
    clearAllControlled();
  });
});
