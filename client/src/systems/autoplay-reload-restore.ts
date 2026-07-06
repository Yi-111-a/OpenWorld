/**
 * 切图=整页重载会重建 PlaybackController（autoPlay 默认 false）：若切图前正在自动播放，
 * 记下来，重载后读回并恢复，避免"切换之后场景暂停时间"。纯 sessionStorage 读写逻辑抽出，
 * 便于不依赖 Phaser/WorldScene 直接测试（镜像 character-label-dom.ts 的抽出模式）。
 */

const AUTOPLAY_RESTORE_KEY = "wx_autoplay_restore";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** 切图前调用：把当前是否在自动播放记下来，供重载后恢复。 */
export function persistAutoPlayForReload(isAutoPlaying: boolean, storage: StorageLike): void {
  if (isAutoPlaying) {
    storage.setItem(AUTOPLAY_RESTORE_KEY, "1");
  } else {
    storage.removeItem(AUTOPLAY_RESTORE_KEY);
  }
}

/**
 * 重载后调用：若切图前正在自动播放则消费该标记并返回 true（调用方应据此 resume()）。
 * 幂等——读到一次后立即清除，不会在下次非切图刷新时误恢复。
 */
export function consumeAutoPlayRestoreFlag(storage: StorageLike): boolean {
  const flag = storage.getItem(AUTOPLAY_RESTORE_KEY);
  if (flag !== "1") return false;
  storage.removeItem(AUTOPLAY_RESTORE_KEY);
  return true;
}
