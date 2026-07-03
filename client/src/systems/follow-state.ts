// client/src/systems/follow-state.ts
// WX-UX-REQ-007 — 跟拍意图的跨「整页重载」持久化（镜像 map-state.ts 的
// wx_active_map / WorldScene 的 wx_recontrol 容错风格：sessionStorage 不可用时静默降级）。
//
// 穿门/跨图切换用整页重载重建场景（既有约定，见 WorldScene.travelToMap），
// React/Phaser 内存态清零；被跟拍角色若随之换图，需要在重载后自动恢复跟拍。

const STORAGE_KEY = "wx_followed_char";

/** 记录当前跟拍的角色 id；传 null 清除（取消跟拍）。sessionStorage 不可用时静默 no-op。 */
export function writeFollowedCharId(id: string | null): void {
  try {
    if (id) sessionStorage.setItem(STORAGE_KEY, id);
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // sessionStorage 不可用（隐私模式/环境限制）时忽略：跟拍退化为不跨重载保留。
  }
}

/** 读取跨重载保留的跟拍角色 id；不可用或未设置时返回 null。 */
export function readFollowedCharId(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

/**
 * 是否应为跨图跟拍触发换图（旁观模式下的既有换图路径，见 WorldScene.travelToMap 未接管分支）。
 * 纯函数：多图世界 + 被跟拍角色的 mapId 已知且与当前激活图不同 → true。
 * 单图世界、角色暂不可见（mapId 为 null/undefined，例如已离线或尚未同步）、
 * 或已在同一张图 → false（不重复触发）。
 */
export function shouldSwitchMapForFollow(
  followedCharMapId: string | null | undefined,
  activeMapId: string | null,
  isMultiMap: boolean,
): boolean {
  if (!isMultiMap) return false;
  if (!followedCharMapId) return false;
  return followedCharMapId !== activeMapId;
}

/**
 * 按 Esc 是否应取消跟拍——只有「正在跟拍」且「没有更高优先级的 Esc 消费者
 * （模态/抽屉等阻塞层，见 input-guards.ts 的 isModalInteractionActive）」时才生效。
 * 纯函数：调用方传入 DOM 查询结果，本函数不碰 DOM。
 */
export function shouldEscCancelFollow(
  isFollowing: boolean,
  isModalInteractionActive: boolean,
): boolean {
  return isFollowing && !isModalInteractionActive;
}
