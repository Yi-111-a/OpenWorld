/**
 * WX-UX-REQ-006 — 心情表情符号映射（服务端 `getEmotionLabel` 中文标签 → 表情符号）。
 * 与 `server/src/core/emotion-manager.ts` 的 9 类标签一一对应；「平静」与未知标签均不显示（空串）。
 * spec/024 §2 表格为唯一真值，改动需同步更新 spec。
 */
export const EMOTION_EMOJI: Record<string, string> = {
  兴奋: "😆",
  满足: "😊",
  安宁: "🙂",
  愤怒: "😠",
  紧张: "😰",
  沮丧: "😞",
  悲伤: "😢",
  无聊: "😑",
  // 平静：故意不登记 → 兜底空串（不显示）。
};

export function emotionToEmoji(emotion: string): string {
  return EMOTION_EMOJI[emotion] || "";
}
