/**
 * WX-ACT-REQ-003 — plan-activity emoji mapping (server `planActivityLabel` Chinese text →
 * emoji), mirroring `emotion-emoji.ts`'s `EMOTION_EMOJI` pattern. Keys are the exact §1
 * text table from spec/028; unknown/empty labels fall back to an empty string (not shown).
 */
export const ACTIVITY_EMOJI: Record<string, string> = {
  卖酒中: "🍶",
  忙着干活: "🔨",
  张罗生意: "🛒",
  闲逛: "🚶",
  歇着呢: "😴",
  吃饭中: "🍚",
  为心事奔忙: "🎯",
};

export function activityToEmoji(label: string | null | undefined): string {
  return ACTIVITY_EMOJI[label ?? ""] || "";
}
