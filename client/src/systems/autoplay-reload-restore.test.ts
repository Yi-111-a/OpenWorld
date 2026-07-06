import { describe, it, expect } from "vitest";
import { persistAutoPlayForReload, consumeAutoPlayRestoreFlag } from "./autoplay-reload-restore";

// 切图=整页重载会重建 PlaybackController（autoPlay 默认 false）——切图前若在自动播放，
// 重载后应自动恢复（而不是"切换之后场景暂停时间"）。这里只测纯 sessionStorage 读写逻辑，
// 不依赖 Phaser/WorldScene（同 character-label-dom.ts 的抽出模式）。

function fakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: () => null,
    get length() {
      return map.size;
    },
  } as Storage;
}

describe("persistAutoPlayForReload / consumeAutoPlayRestoreFlag", () => {
  it("切图前正在自动播放 → 记下标记 → 重载后消费得到 true 且被清除（幂等）", () => {
    const storage = fakeStorage();
    persistAutoPlayForReload(true, storage);
    expect(storage.getItem("wx_autoplay_restore")).toBe("1");

    expect(consumeAutoPlayRestoreFlag(storage)).toBe(true);
    // 消费后立即清除，避免下次非切图刷新时误恢复。
    expect(storage.getItem("wx_autoplay_restore")).toBeNull();
    expect(consumeAutoPlayRestoreFlag(storage)).toBe(false);
  });

  it("切图前未在自动播放 → 不写标记（或清除旧标记）→ 重载后消费得到 false", () => {
    const storage = fakeStorage();
    storage.setItem("wx_autoplay_restore", "1"); // 模拟遗留的旧标记
    persistAutoPlayForReload(false, storage);
    expect(storage.getItem("wx_autoplay_restore")).toBeNull();
    expect(consumeAutoPlayRestoreFlag(storage)).toBe(false);
  });

  it("从未写过标记 → 消费得到 false（默认行为不变）", () => {
    const storage = fakeStorage();
    expect(consumeAutoPlayRestoreFlag(storage)).toBe(false);
  });
});
