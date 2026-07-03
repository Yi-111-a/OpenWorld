/**
 * WX-UX-REQ-001 — 快进演出降级判定（纯函数，供 PlaybackController 与测试共用）。
 *
 * 基准 3000ms/tick：×0.5→6000、×1→3000、×2→1500 走完整演出；
 * ×8→375、×16→188 低于阈值 → 演出降级：不逐事件排演出队列（对话气泡/移动插值为 0），
 * 每 tick 直接快照刷新（scene_sync_characters → syncCharactersFromServer），并跳过日终幕布等待。
 */
export const FAST_FORWARD_DEGRADE_THRESHOLD_MS = 1000;

export function shouldDegradePlayback(tickIntervalMs: number): boolean {
  return tickIntervalMs < FAST_FORWARD_DEGRADE_THRESHOLD_MS;
}
