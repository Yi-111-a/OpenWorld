/**
 * WX-UX-REQ-005 — 同屏对话气泡并发上限（防刷屏）纯函数，供 WorldScene 与单测共用。
 * 达到上限时该轮台词延后播放（不丢弃），下次检查点（既有 lane 定时器）再补播。
 */
export const MAX_CONCURRENT_DIALOGUE_BUBBLES = 4;

export interface BubbleVisible {
  isBubbleVisible(): boolean;
}

/** 统计当前可见气泡数（零 IO 纯函数，遍历传入的精灵只读快照）。 */
export function countVisibleBubbles(sprites: Iterable<BubbleVisible>): number {
  let count = 0;
  for (const sprite of sprites) {
    if (sprite.isBubbleVisible()) count++;
  }
  return count;
}

/** 是否应延后本轮对话气泡（达到或超过并发上限）。 */
export function shouldDeferDialogueTurn(
  visibleCount: number,
  cap: number = MAX_CONCURRENT_DIALOGUE_BUBBLES,
): boolean {
  return visibleCount >= cap;
}
