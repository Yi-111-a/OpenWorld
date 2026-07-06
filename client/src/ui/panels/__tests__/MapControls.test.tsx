import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render } from "@testing-library/react";
import { MapControls } from "../MapControls";

// WX-MAP-REQ-005 回归 —— 小地图底图必须走 mapAssetUrls()（当前图自带 assets），
// 不能像旧代码那样硬编码根路径 "/assets/map/06-background.png"：chain-C / structure-first
// 生成的世界无论几张图都把文件嵌套写在 map/<mapId>/ 下，硬编码根路径会 404（见 map-state.ts 注释）。

const mapAssetUrlsMock = vi.fn();
vi.mock("../../../systems/map-state", () => ({
  mapAssetUrls: () => mapAssetUrlsMock(),
}));

class FakeBus {
  private m = new Map<string, Set<(...a: unknown[]) => void>>();
  on(e: string, f: (...a: unknown[]) => void) {
    (this.m.get(e) ?? this.m.set(e, new Set()).get(e)!).add(f);
    return this;
  }
  off(e: string, f: (...a: unknown[]) => void) {
    this.m.get(e)?.delete(f);
    return this;
  }
  emit(e: string, ...a: unknown[]) {
    this.m.get(e)?.forEach((f) => f(...a));
    return true;
  }
}

// 捕获组件里 `new Image()` 之后赋的 .src，不实际发网络请求。
let capturedSrcs: string[] = [];
class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private _src = "";
  set src(v: string) {
    this._src = v;
    capturedSrcs.push(v);
  }
  get src() {
    return this._src;
  }
}

describe("MapControls 小地图底图（回归）", () => {
  beforeEach(() => {
    capturedSrcs = [];
    mapAssetUrlsMock.mockReset();
    vi.stubGlobal("Image", FakeImage);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("挂载时用当前图的 mapAssetUrls().background，而不是硬编码路径", () => {
    mapAssetUrlsMock.mockReturnValue({
      tmj: "/assets/map/gen-town-1/06-final.tmj",
      background: "/assets/map/gen-town-1/06-background.png",
    });
    const bus = new FakeBus();
    render(<MapControls eventBus={bus as unknown as Phaser.Events.EventEmitter} />);

    expect(capturedSrcs).toEqual(["/assets/map/gen-town-1/06-background.png"]);
  });

  it("map_changed 事件触发后按新图重新解析底图路径", () => {
    mapAssetUrlsMock.mockReturnValue({
      tmj: "/assets/map/gen-town-1/06-final.tmj",
      background: "/assets/map/gen-town-1/06-background.png",
    });
    const bus = new FakeBus();
    render(<MapControls eventBus={bus as unknown as Phaser.Events.EventEmitter} />);

    mapAssetUrlsMock.mockReturnValue({
      tmj: "/assets/map/gen-town-2/06-final.tmj",
      background: "/assets/map/gen-town-2/06-background.png",
    });
    bus.emit("map_changed", { mapId: "gen-town-2" });

    expect(capturedSrcs).toEqual([
      "/assets/map/gen-town-1/06-background.png",
      "/assets/map/gen-town-2/06-background.png",
    ]);
  });
});
