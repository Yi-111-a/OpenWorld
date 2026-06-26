// server/src/core/needs.ts
// 玩家数值与需求纯领域规则（Phase 4 / WX-NEED-REQ-001/002/003）。零 IO、可单测。
// 两条数值：生命值 hp（不自动衰减，药恢复）+ 体力 stamina（按 game tick 自动衰减，食物/酒恢复）。
// 体力=0 → 跑不动（软惩罚由客户端 gate，规则函数在此）。LLM 永不直接改数值（命令+校验+落库）。

export const NEEDS_MAX = 100;
// 体力衰减：约每**游戏日** −20%（按该世界一天的 tick 数均摊到每 tick）。
// 一天的 tick 数随世界 scene 配置而变，故按天表达、运行时除以 ticksPerDay 得每 tick 速率。
export const STAMINA_DECAY_PER_DAY = 20;

/** 由"每天 −20%"换算每 tick 体力衰减速率（ticksPerDay 来自 getTicksPerScene）。 */
export function staminaDecayPerTick(ticksPerDay: number): number {
  return STAMINA_DECAY_PER_DAY / Math.max(1, ticksPerDay);
}

export interface NeedsRow {
  hp: number;
  stamina: number;
  updatedTick: number;
}

export interface Needs {
  hp: number;
  stamina: number;
}

function clamp(v: number): number {
  return Math.max(0, Math.min(NEEDS_MAX, Math.round(v)));
}

/**
 * 惰性结算：按"距上次更新过了多少 game tick"把体力衰减到当前值（生命值不自动衰减）。
 * currentAbsTick 应 >= row.updatedTick；逆行（重载到更早时间）时不增体力，取 max(0, elapsed)。
 * decayPerTick 由 staminaDecayPerTick(ticksPerDay) 得出（每天 −20%）。
 */
export function settleNeeds(row: NeedsRow, currentAbsTick: number, decayPerTick: number): Needs {
  const elapsed = Math.max(0, currentAbsTick - row.updatedTick);
  const stamina = clamp(row.stamina - decayPerTick * elapsed);
  return { hp: clamp(row.hp), stamina };
}

export type NeedStat = "hp" | "stamina";

export interface ItemEffect {
  stat: NeedStat;
  amount: number;
}

// 物品 → 效果（确定性，按名称关键词优先于 kind）。
// 药（生命）：药/膏/剂/丹/参/符? no. 酒（体力小）：酒。食物（体力）：饼/糖/茶/饭/面/肉/汤/粥/果/蜜/酒? no.
const MEDICINE_KW = ["药", "膏", "剂", "丹", "参"];
const WINE_KW = ["酒"];
const FOOD_KW = ["饼", "糖", "茶", "饭", "面", "肉", "汤", "粥", "果", "蜜", "bun", "soup", "wine", "tea", "snack", "sugar"];

/** 解析物品的使用效果；不可食用/不可药用 → null。 */
export function resolveItemEffect(name: string, kind: string): ItemEffect | null {
  const n = String(name);
  if (MEDICINE_KW.some((k) => n.includes(k))) return { stat: "hp", amount: 25 };
  if (WINE_KW.some((k) => n.includes(k))) return { stat: "stamina", amount: 10 };
  if (FOOD_KW.some((k) => n.includes(k))) return { stat: "stamina", amount: 20 };
  // 兜底：consumable 类一律视为食物（+体力 15）；tool/treasure/key 不可用。
  if (kind === "consumable") return { stat: "stamina", amount: 15 };
  return null;
}

/** 把效果应用到当前需求（钳到 0–100）。 */
export function applyEffect(needs: Needs, effect: ItemEffect): Needs {
  if (effect.stat === "hp") return { hp: clamp(needs.hp + effect.amount), stamina: needs.stamina };
  return { hp: needs.hp, stamina: clamp(needs.stamina + effect.amount) };
}
