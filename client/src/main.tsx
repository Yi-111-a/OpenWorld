import "./i18n";
import Phaser from "phaser";
import { createRoot } from "react-dom/client";
import { BootScene } from "./scenes/BootScene";
import { WorldScene } from "./scenes/WorldScene";
import { App } from "./ui/App";
import { EventBus } from "./EventBus";

// Dev-only design-system preview at /ui-preview. It does NOT boot Phaser and
// never touches gameplay; the normal game path below is unchanged. Lazy import
// keeps the preview (and all 155 UI assets) out of the regular game bundle.
if (import.meta.env.DEV && window.location.pathname === "/ui-preview") {
  const uiRoot = document.getElementById("ui-root")!;
  void import("./ui/pages/UiPreviewPage").then(({ UiPreviewPage }) => {
    createRoot(uiRoot).render(<UiPreviewPage />);
  });
} else {
  bootGame();
}

function bootGame() {
const game = new Phaser.Game({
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
