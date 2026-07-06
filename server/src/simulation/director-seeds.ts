// server/src/simulation/director-seeds.ts
// WX-DIR-REQ-001/002 — 导演系统种子事件库（纯数据 + 纯函数选取）。
// 零 IO、零挂钟、零未播种随机；同输入 → 逐字节同输出。Spec: spec/023-living-town-director.md.

/** One memory injection rule for a seed event: who gets a first-person memory, and what it says. */
export interface DirectorSeedMemoryInjection {
  /**
   * Role-keyword filter (substring match against the NPC's `role` string, mirroring
   * templates.ts's KEYWORD_BUCKETS approach) — matches ANY NPC whose role contains this
   * substring. Omitted / "all" → every NPC within `scope`.
   */
  targetRoleKeyword?: string;
  /** First-person memory content written to matching NPCs (offline deterministic template). */
  content: string;
  /** Importance 6–8 per docs/living-town-plan.md §5. */
  importance: number;
}

export interface DirectorSeedEvent {
  /** Stable id, e.g. "cargo_theft". Used for the 7-game-day no-repeat cooldown key. */
  id: string;
  /** Broadcast text (offline template; may be polished online, see director.ts). */
  broadcast: string;
  /** "global" → world-wide broadcast; "map" → caller picks one populated map, seeded. */
  scope: "global" | "map";
  /** Tags for drama/diffusion measurement (merged with "director"/"seeded_event"). */
  tags: string[];
  /** Optional per-role memory injections (importance 6-8, docs/living-town-plan.md §5). */
  memoryInjections?: DirectorSeedMemoryInjection[];
  /**
   * WX-DIR-REQ-003（spec/023 扩展，见 director.ts 头部注释）—— 关系张力主题种子专用标记。
   * "conflict" → 仅当存在一对好感跌向/已达"仇人"阈值的角色时才被选中（`pickDirectorSeed` 的
   * 调用方 `maybeDirect` 负责过滤，本模块的 `pickDirectorSeed` 本身不感知关系数据）；
   * "reconciliation" → 仅当存在一对好感从仇人回升（正在回暖）的角色时才被选中。
   * 缺省（undefined）→ 普通种子，无关系前提，任何时候都可能被选中（既有行为）。
   * `broadcast`/`memoryInjections[].content` 里的 `{a}`/`{b}` 占位符会被 director.ts
   * 替换成涉事双方的真实角色名（`{a}`=好感较低一方/施为方，`{b}`=另一方，
   * 由调用方在选定具体角色对后做字符串替换，本模块不做替换、只存模板）。
   */
  relationshipTheme?: "conflict" | "reconciliation";
}

/**
 * ≥6 seed events matching the cyberpunk canal-district tone of the shipped world
 * (docs/living-town-plan.md §5: 货船失窃/停电/神秘外客/摊位整顿/酒吧匿名留言/码头加班令).
 * All content is offline-deterministic Chinese text — no LLM call required to use these.
 */
export const DIRECTOR_SEEDS: DirectorSeedEvent[] = [
  {
    id: "cargo_theft",
    broadcast: "码头传来消息：昨夜一艘货船的货物不翼而飞，运河区的人们议论纷纷。",
    scope: "global",
    tags: ["crime", "mystery"],
    memoryInjections: [
      {
        targetRoleKeyword: "船",
        content: "听说码头昨夜丢了一船货，同行们都在猜是谁干的。",
        importance: 7,
      },
    ],
  },
  {
    id: "blackout",
    broadcast: "运河区突然停电，街面上一片漆黑，只有零星的灯笼还亮着。",
    scope: "global",
    tags: ["mystery", "conflict"],
    memoryInjections: [
      {
        content: "昨夜停电，整条街都黑漆漆的，让人心里发慌。",
        importance: 6,
      },
    ],
  },
  {
    id: "mysterious_visitor",
    broadcast: "一个陌生的外客出现在市集，穿着讲究，谁也不知道他是什么来路。",
    scope: "map",
    tags: ["mystery"],
    memoryInjections: [
      {
        targetRoleKeyword: "摊",
        content: "今天市集来了个生面孔，衣着不像本地人，看着挺神秘。",
        importance: 7,
      },
    ],
  },
  {
    id: "stall_crackdown",
    broadcast: "衙门派人整顿摊位，说是要收拾街面，摊主们都紧张起来。",
    scope: "map",
    tags: ["conflict"],
    memoryInjections: [
      {
        targetRoleKeyword: "摊",
        content: "衙门今天来整顿摊位了，往后摆摊怕是要多留个心眼。",
        importance: 8,
      },
    ],
  },
  {
    id: "anonymous_note",
    broadcast: "酒吧柜台上留了一张匿名字条，写着谁谁谁的秘密，惹得客人们窃窃私语。",
    scope: "map",
    tags: ["mystery", "betrayal"],
    memoryInjections: [
      {
        targetRoleKeyword: "酒",
        content: "柜台上不知谁留了张匿名字条，说的事挺蹊跷，得留意着点。",
        importance: 7,
      },
    ],
  },
  {
    id: "dock_overtime_order",
    broadcast: "码头突然下了加班令，说是有批急货要连夜赶工，工人们叫苦不迭。",
    scope: "map",
    tags: ["conflict"],
    memoryInjections: [
      {
        targetRoleKeyword: "船",
        content: "码头下了加班令，今晚怕是要连夜干活了，累是真累。",
        importance: 6,
      },
      {
        targetRoleKeyword: "工头",
        content: "上头突然要求加班赶工，得把这事安排下去。",
        importance: 7,
      },
    ],
  },
  // WX-DIR-REQ-003（spec/023 扩展）—— 关系张力主题种子：{a}/{b} 由 director.ts 在选定具体
  // 关系对后替换为真实角色名。仅当 maybeDirect 检测到对应关系信号时才会被选中（见
  // director.ts 的 selectRelationshipThemedSeed）。
  {
    id: "public_feud",
    broadcast: "{a}和{b}在街面上又吵了起来，两人之间的梁子看来是结下了，街坊们都躲着走。",
    scope: "global",
    tags: ["conflict", "relationship"],
    relationshipTheme: "conflict",
    memoryInjections: [
      {
        content: "{a}和{b}又当众吵了一架，这仇怕是一时半会儿解不开了。",
        importance: 7,
      },
    ],
  },
  {
    id: "reconciliation_chance",
    broadcast: "有人瞧见{a}在酒吧门口犹豫了好一阵，像是想跟{b}把话说开，却没敢上前。",
    scope: "map",
    tags: ["reconciliation", "relationship"],
    relationshipTheme: "reconciliation",
    memoryInjections: [
      {
        content: "听说{a}这几天一直想找{b}把之前的事说开，也许是个和解的机会。",
        importance: 6,
      },
    ],
  },
];

/** FNV-1a-ish string hash → 32-bit unsigned. Stable across platforms/runs. */
export function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * WX-DIR-REQ-001 — deterministically pick one seed event NOT in `usedRecently` (a set/array of
 * seed ids already used within the cooldown window, computed by the caller). Empty candidate
 * pool (all seeds recently used) → null (not an error; caller skips injection for the day).
 * Pure: same (seeds, usedRecently, seedNum) → same output.
 */
export function pickDirectorSeed(
  seeds: DirectorSeedEvent[],
  usedRecently: Iterable<string>,
  seedNum: number,
): DirectorSeedEvent | null {
  const used = new Set(usedRecently);
  const candidates = seeds.filter((s) => !used.has(s.id));
  if (candidates.length === 0) return null;
  const idx = Math.abs(seedNum) % candidates.length;
  return candidates[idx];
}

/**
 * WX-DIR-REQ-003（spec/023 扩展）—— 同 `pickDirectorSeed`，但只在带有指定
 * `relationshipTheme` 的种子里选（其余排除逻辑/确定性选取算法完全一致，只是候选池先按主题
 * 过滤一次）。候选为空（该主题没有种子，或全部在冷却中）→ `null`，调用方（`maybeDirect`）
 * 决定是否退化为普通 `pickDirectorSeed` 全池选取。纯函数：同输入同输出。
 */
export function pickThemedDirectorSeed(
  seeds: DirectorSeedEvent[],
  usedRecently: Iterable<string>,
  seedNum: number,
  theme: "conflict" | "reconciliation",
): DirectorSeedEvent | null {
  const themed = seeds.filter((s) => s.relationshipTheme === theme);
  return pickDirectorSeed(themed, usedRecently, seedNum);
}
