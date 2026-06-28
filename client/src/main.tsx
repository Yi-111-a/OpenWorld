import "./i18n";
import Phaser from "phaser";
import { createRoot } from "react-dom/client";
import { BootScene } from "./scenes/BootScene";
import { WorldScene } from "./scenes/WorldScene";
import { App } from "./ui/App";
import { EventBus } from "./EventBus";
import { loadMapInfo } from "./systems/map-state";

// Dev-only design-system preview at /ui-preview. It does NOT boot Phaser and
// never touches gameplay; the normal game path (boot()) below is unchanged.
// Lazy import keeps the preview (and all 155 UI assets) out of the regular game
// bundle, and the whole branch is DCE'd in production (import.meta.env.DEV).
if (import.meta.env.DEV && window.location.pathname === "/ui-preview") {
  const uiRoot = document.getElementById("ui-root")!;
  void import("./ui/pages/UiPreviewPage").then(({ UiPreviewPage }) => {
    createRoot(uiRoot).render(<UiPreviewPage />);
  });
} else {
  void boot();
}

// 多图：在创建 Phaser 之前先拉取地图信息（确定激活图），使 BootScene.preload 能**同步**排入
// 正确的地图资产（Phaser 不会等待 preload 中 await 之后再排入的加载）。单图世界用根路径。
async function boot() {
  try {
    await loadMapInfo();
  } catch {
    // 拉取失败 → 退化为单图根路径。
  }

  new Phaser.Game({
    type: Phaser.AUTO,
    width: window.innerWidth,
    height: window.innerHeight,
    parent: "game-root",
    transparent: true,
    render: { antialias: true, roundPixels: false },
    scale: { mode: Phaser.Scale.RESIZE },
    scene: [BootScene, WorldScene],
  });

  const uiRoot = document.getElementById("ui-root")!;
  createRoot(uiRoot).render(<App eventBus={EventBus.instance} />);
}
