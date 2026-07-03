// test/experiment-bad-reputation.test.ts
// WX-EXP-REQ-003 / WX-EXP-AC-003（spec/022）——「坏名声传得比人快」：
// hearsay 获知好友被攻击 → 对施暴者 -15（方案 §4.3 表定值；spec/020 当期未做、本 spec 立项落地）。
//
// 三层验证：
//  1) 纯规则单测（表驱动）：攻击语义 tags 构造/解析往返、惩罚判定的全部拒绝分支；
//  2) 编排层：combat_attack 事件 → 受害者亲历记忆（带机器可读 tags、事件 id 去重、门控关零写入）；
//     hearsay 扫描：好友 -15、非好友/当事人不触发、记忆 id 去重幂等；
//  3) 端到端涌现实验：A 经现有命令层攻击 B → 推进 1 游戏日（对话/八卦全自主）→
//     未在场的 C（B 的朋友）经 hearsay 获知且对 A 好感下降；非好友旁观者 D 同样听说但不受罚。

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initDatabase, closeDb } from "../server/src/store/db.js";
import { appendEvent } from "../server/src/store/event-store.js";
import { generateId } from "../server/src/utils/id-generator.js";
import * as memoryStore from "../server/src/store/memory-store.js";
import {
  getRelationship,
  upsertRelationship,
} from "../server/src/store/relationship-store.js";
import {
  applyEventForRelationships,
  scanAndApplyNewEvents,
  scanHearsayForRelationshipPenalties,
  VICTIM_ATTACK_MEMORY_IMPORTANCE,
} from "../server/src/simulation/relationship-listener.js";
import {
  HEARSAY_FRIEND_ATTACKED_AFFINITY_DELTA,
  buildAttackMemoryTags,
  parseAttackMemoryTags,
  resolveHearsayAttackPenalty,
} from "../server/src/core/relationship.js";
import type { SimulationEvent } from "../server/src/types/index.js";
import type { MemoryEntry } from "../server/src/types/character.js";
import { createMultimapWorldDir } from "./helpers/multimap-world.js";
import { runEmergenceExperiment } from "./helpers/emergence-experiment.js";

/* ------------------------------------------------------------------ *
 * 1) 纯规则单测（零 IO）
 * ------------------------------------------------------------------ */

describe("WX-EXP-AC-003.1 纯规则：攻击语义 tags + 惩罚判定", () => {
  it("buildAttackMemoryTags / parseAttackMemoryTags 往返一致", () => {
    const tags = buildAttackMemoryTags("npc_zhang", "npc_azhou");
    expect(tags).toEqual(["combat", "attack:npc_zhang", "victim:npc_azhou"]);
    expect(parseAttackMemoryTags(tags)).toEqual({
      attackerId: "npc_zhang",
      victimId: "npc_azhou",
    });
    // hearsay 透传后混入其他 tags 也能解析（顺序无关，取首个前缀命中）。
    expect(parseAttackMemoryTags(["hearsay", "hearsay:gen1", ...tags])).toEqual({
      attackerId: "npc_zhang",
      victimId: "npc_azhou",
    });
  });

  it("缺 tag / 空 id → null", () => {
    expect(parseAttackMemoryTags([])).toBeNull();
    expect(parseAttackMemoryTags(["combat", "attack:npc_zhang"])).toBeNull(); // 缺 victim
    expect(parseAttackMemoryTags(["combat", "victim:npc_azhou"])).toBeNull(); // 缺 attack
    expect(parseAttackMemoryTags(["attack:", "victim:npc_azhou"])).toBeNull(); // 空 id
  });

  it("resolveHearsayAttackPenalty：仅 好友(朋友/恋人) 且 持有者∉{施暴者,受害者} → -15/0", () => {
    const base = { holderId: "C", attackerId: "A", victimId: "B" };
    // 表驱动：标签 × 期望。
    const table: Array<[string, { affinity: number; familiarity: number } | null]> = [
      ["朋友", { affinity: HEARSAY_FRIEND_ATTACKED_AFFINITY_DELTA, familiarity: 0 }],
      ["恋人", { affinity: HEARSAY_FRIEND_ATTACKED_AFFINITY_DELTA, familiarity: 0 }],
      ["陌生人", null],
      ["熟人", null],
      ["仇人", null],
      ["superior", null], // 出生固定标签不触发
    ];
    for (const [label, expected] of table) {
      expect(resolveHearsayAttackPenalty({ ...base, holderToVictimLabel: label })).toEqual(
        expected,
      );
    }
    // 当事人拒绝分支：持有者=施暴者 / 持有者=受害者 / 施暴者=受害者。
    expect(
      resolveHearsayAttackPenalty({ holderId: "A", attackerId: "A", victimId: "B", holderToVictimLabel: "朋友" }),
    ).toBeNull();
    expect(
      resolveHearsayAttackPenalty({ holderId: "B", attackerId: "A", victimId: "B", holderToVictimLabel: "朋友" }),
    ).toBeNull();
    expect(
      resolveHearsayAttackPenalty({ holderId: "C", attackerId: "A", victimId: "A", holderToVictimLabel: "朋友" }),
    ).toBeNull();
  });
});

/* ------------------------------------------------------------------ *
 * 2) 编排层（真实 SQLite，镜像 relationship-accumulate.test.ts 手法）
 * ------------------------------------------------------------------ */

describe("WX-EXP-AC-003.2/003.4 编排：受害者记忆 + hearsay 扫描", () => {
  let dbPath: string;
  const ORIGINAL_GATE = process.env.WX_AGENT_BRAIN;

  beforeEach(() => {
    dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wx-exp3-unit-")), "state.db");
    initDatabase(dbPath);
  });

  afterEach(() => {
    closeDb();
    try {
      fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
    } catch {
      /* best effort */
    }
    if (ORIGINAL_GATE === undefined) delete process.env.WX_AGENT_BRAIN;
    else process.env.WX_AGENT_BRAIN = ORIGINAL_GATE;
  });

  function combatAttackEvent(attacker: string, victim: string): SimulationEvent {
    return {
      id: generateId(),
      gameDay: 1,
      gameTick: 3,
      type: "combat_attack",
      actorId: attacker,
      targetId: victim,
      location: "main_area",
      data: { attackerId: attacker, targetId: victim, damage: 20, targetHpBefore: 100, targetHpAfter: 80, defeated: false },
      tags: ["combat"],
    };
  }

  function attackHearsayMemory(holderId: string, attackerId: string, victimId: string): MemoryEntry {
    return {
      id: generateId(),
      characterId: holderId,
      type: "hearsay",
      content: `听说，遭到「${attackerId}」的攻击，受了伤，心有余悸`,
      gameDay: 1,
      gameTick: 9,
      importance: 5,
      emotionalValence: -2,
      emotionalIntensity: 3,
      relatedCharacters: [victimId],
      relatedLocation: "main_area",
      relatedObjects: [],
      tags: ["dialogue", ...buildAttackMemoryTags(attackerId, victimId), "hearsay", "hearsay:gen1"],
      decayFactor: 1.0,
      accessCount: 0,
      isLongTerm: false,
      sourceCharacterId: victimId,
      viaCharacterId: victimId,
      generation: 1,
    };
  }

  it("门控开：combat_attack 事件 → 受害者获一条带攻击语义 tags 的亲历记忆；事件 id 去重不重复写", () => {
    process.env.WX_AGENT_BRAIN = "1";
    const ev = combatAttackEvent("npc_zhang", "npc_azhou");
    appendEvent(ev);

    scanAndApplyNewEvents();
    const victimMems = memoryStore
      .getMemoriesByCharacter("npc_azhou")
      .filter((m) => m.type === "experience" && parseAttackMemoryTags(m.tags));
    expect(victimMems).toHaveLength(1);
    expect(victimMems[0].importance).toBe(VICTIM_ATTACK_MEMORY_IMPORTANCE);
    expect(victimMems[0].tags).toContain("attack:npc_zhang");
    expect(victimMems[0].tags).toContain("victim:npc_azhou");
    expect(victimMems[0].relatedCharacters).toContain("npc_zhang");
    // 既有 -40 路径同事务生效（spec/020 保持）。
    expect(getRelationship("npc_azhou", "npc_zhang").affinity).toBe(-40);

    // 同一事件再次扫描/直接重放 → 不重复写（id 去重）。
    scanAndApplyNewEvents();
    applyEventForRelationships(ev);
    expect(
      memoryStore
        .getMemoriesByCharacter("npc_azhou")
        .filter((m) => m.type === "experience" && parseAttackMemoryTags(m.tags)),
    ).toHaveLength(1);
  });

  it("门控关（默认）：combat_attack 事件不产生任何受害者记忆", () => {
    delete process.env.WX_AGENT_BRAIN;
    const ev = combatAttackEvent("npc_zhang", "npc_azhou");
    appendEvent(ev);
    applyEventForRelationships(ev);
    scanAndApplyNewEvents();
    expect(memoryStore.getMemoriesByCharacter("npc_azhou")).toHaveLength(0);
    expect(scanHearsayForRelationshipPenalties()).toEqual({ applied: 0 });
  });

  it("hearsay 扫描：好友持有者 -15（状态机重判）、幂等去重、非好友/当事人不触发", () => {
    process.env.WX_AGENT_BRAIN = "1";
    // C 是受害者 B 的朋友；D 是陌生人；A 是施暴者本人。
    upsertRelationship({
      fromId: "npc_chen",
      toId: "npc_azhou",
      affinity: 50,
      familiarity: 20,
      label: "朋友",
      labelIsFixed: false,
      dailyKey: null,
      dailyAffinityUsed: 0,
      dailyFamiliarityUsed: 0,
    });
    memoryStore.insertMemory(attackHearsayMemory("npc_chen", "npc_zhang", "npc_azhou"));
    memoryStore.insertMemory(attackHearsayMemory("npc_daniu", "npc_zhang", "npc_azhou"));
    memoryStore.insertMemory(attackHearsayMemory("npc_zhang", "npc_zhang", "npc_azhou"));

    const first = scanHearsayForRelationshipPenalties();
    expect(first).toEqual({ applied: 1 }); // 只有好友 C 触发
    expect(getRelationship("npc_chen", "npc_zhang").affinity).toBe(
      HEARSAY_FRIEND_ATTACKED_AFFINITY_DELTA,
    );
    // 非好友旁观者 D 与施暴者本人 A：零变化。
    expect(getRelationship("npc_daniu", "npc_zhang").affinity).toBe(0);
    expect(getRelationship("npc_zhang", "npc_zhang").affinity).toBe(0);
    // C 对 B（受害者）的好感不因此变化。
    expect(getRelationship("npc_chen", "npc_azhou").affinity).toBe(50);

    // 幂等：追加调用 applied=0 且数值不再变化（记忆 id 去重）。
    expect(scanHearsayForRelationshipPenalties()).toEqual({ applied: 0 });
    expect(getRelationship("npc_chen", "npc_zhang").affinity).toBe(
      HEARSAY_FRIEND_ATTACKED_AFFINITY_DELTA,
    );
  });
});

/* ------------------------------------------------------------------ *
 * 3) 端到端涌现实验（真实命令层攻击 + 1 游戏日自主对话/八卦）
 * ------------------------------------------------------------------ */

// 字典序最小者成为对话枢纽（单点同位 + 最近邻 id 破平）。让**好友 C** 当枢纽：
// C 每日与全员对话 → 必然与受害者 B 碰面 → B 的遭遇记忆（importance 8）经八卦传给 C。
// A/B 因既有自主反击（stepAiCombat）会持续互殴——枢纽放在局外的 C 上，传播网络不受影响。
const FRIEND = "npc_azhen"; // C（枢纽；B 的朋友，未在场 → 只能经 hearsay 获知）
const BYSTANDER = "npc_daniu"; // D（非好友旁观者，可能同样听说但不受罚）
const VICTIM = "npc_laozhou"; // B（被攻击者）
const ATTACKER = "npc_zhang"; // A（施暴者，字典序最大 → 非枢纽）

describe("WX-EXP-REQ-003 坏名声传得比人快（AC-003.3 端到端）", () => {
  it(
    "A 经命令层攻击 B → 1 游戏日自主传播 → 未在场好友 C 对 A 好感下降；非好友 D 不受罚；零网络",
    { timeout: 300_000 },
    async () => {
      const worldDir = createMultimapWorldDir({
        characters: [
          { id: FRIEND, role: "夜市摊主", mapId: "cell_0_0" },
          { id: BYSTANDER, role: "码头挑夫", mapId: "cell_0_0" },
          { id: VICTIM, role: "酒吧老板", mapId: "cell_0_0" },
          { id: ATTACKER, role: "驳船船工", mapId: "cell_0_0" },
        ],
        multiDay: true,
        relationships: [
          { fromId: FRIEND, toId: VICTIM, label: "朋友", affinity: 50, familiarity: 20 },
          { fromId: VICTIM, toId: FRIEND, label: "朋友", affinity: 50, familiarity: 20 },
        ],
      });
      try {
        const result = await runEmergenceExperiment({
          worldDir,
          seed: 424242,
          days: 1,
          probes: [],
          setup: async (world) => {
            // 现有命令层：与 POST /api/attack 同一 combat-service（校验+单事务+combat_attack 事件）。
            const { attack } = await import("../server/src/services/combat-service.js");
            const r = attack(ATTACKER, VICTIM, {
              characterManager: world.characterManager,
              worldManager: world.worldManager,
            });
            expect(r.ok).toBe(true);
            // 传播读的是 memoryManager 缓存——setup 阶段经 store 直写的受害者记忆需失效缓存
            // （生产 tick 路径中 finalize 先 addMemory 会自然失效，此处是 tick 前注入）。
            world.characterManager.memoryManager.clearCache();
          },
        });

        const rel = new Map(
          result.relationships.map((r) => [`${r.fromId}->${r.toId}`, r] as const),
        );

        // ---- 未在场的好友 C：hearsay 获知 + 对施暴者好感下降（实验前 C→A 无记录=0）。
        expect(result.hearsayPenaltiesApplied).toBeGreaterThanOrEqual(1);
        const cToA = rel.get(`${FRIEND}->${ATTACKER}`);
        expect(cToA).toBeDefined();
        expect(cToA!.affinity).toBeLessThan(0);
        // C 从未卷入任何 combat 事件（未在场）：其负分只能来自 hearsay 惩罚。
        // 惩罚 -15 + 当日正向封顶最多 +6 → 仍应 ≤ -9。
        expect(cToA!.affinity).toBeLessThanOrEqual(-9);

        // ---- 未在场好友 C 的获知路径确为 hearsay：C 持有攻击语义 hearsay。
        // （B 的遭遇记忆 importance=8 > 寒暄记忆 5，八卦候选选择对 id 平局鲁棒。）
        expect(result.attackHearsayHolders).toContain(FRIEND);

        // ---- 非好友旁观者 D 不受罚（好友门控）。D 是否**恰好也听说**取决于二跳八卦在
        // importance 并列时的 id 平局（非确定性面，见 spec/022 §1），故此处只断言
        // 「无论听没听说都不受罚」；「持有同款 hearsay 的非好友不受罚」的确定性保证
        // 由上方 AC-003.2/003.4 编排层单测显式覆盖（D 显式持有 → applied 仍为 1）。
        const dToA = rel.get(`${BYSTANDER}->${ATTACKER}`);
        const dAffinity = dToA?.affinity ?? 0;
        expect(dAffinity).toBeGreaterThanOrEqual(0);

        // ---- 受害者 B：既有 -40 路径不受新规则影响（±当日对话正向封顶 6）。
        const bToA = rel.get(`${VICTIM}->${ATTACKER}`);
        expect(bToA).toBeDefined();
        expect(bToA!.affinity).toBeLessThanOrEqual(-34);

        // ---- 好友关系是传播前提而非结果：C→B 仍为朋友档（种子 50 ± 当日封顶）。
        const cToB = rel.get(`${FRIEND}->${VICTIM}`)!;
        expect(cToB.affinity).toBeGreaterThanOrEqual(50);

        // ---- 离线。
        expect(result.fetchCalls).toBe(0);

        // 供证据采集。
        // eslint-disable-next-line no-console
        console.log(
          `[WX-EXP-003] C(${FRIEND})->A(${ATTACKER}) affinity=${cToA!.affinity}; ` +
            `D(${BYSTANDER})->A affinity=${dAffinity}; B(${VICTIM})->A affinity=${bToA!.affinity}; ` +
            `hearsayPenaltiesApplied=${result.hearsayPenaltiesApplied}; ` +
            `attackHearsayHolders=${result.attackHearsayHolders.join(",")}`,
        );
      } finally {
        fs.rmSync(worldDir, { recursive: true, force: true });
      }
    },
  );
});
