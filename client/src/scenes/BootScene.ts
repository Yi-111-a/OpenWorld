import Phaser from "phaser";
import { SPRITE_FRAME_WIDTH, SPRITE_FRAME_HEIGHT } from "../config/game-config";
import { mapAssetUrls } from "../systems/map-state";

export class BootScene extends Phaser.Scene {
  constructor() {
    super("BootScene");
  }

  private async fetchCharacterManifest(): Promise<string[]> {
    try {
      const res = await fetch("/api/characters");
      const characters: { id: string }[] = await res.json();
      return characters.map((c) => c.id);
    } catch {
      return [];
    }
  }

  async preload() {
    const w = this.cameras.main.width;
    const h = this.cameras.main.height;

    this.add.text(w / 2, h / 2 - 20, "WorldX", {
      fontSize: "24px",
      color: "#e0e0e0",
      fontFamily: "Arial",
    }).setOrigin(0.5);

    const barW = 320;
    const barY = h / 2 + 20;
    const barX = (w - barW) / 2;

    this.add.rectangle(barX + barW / 2, barY + 3, barW, 6, 0x333333);
    const barFill = this.add.rectangle(barX, barY, 1, 6, 0x74b9ff).setOrigin(0, 0);

    const statusText = this.add.text(w / 2, barY + 24, "Loading...", {
      fontSize: "12px",
      color: "#888",
      fontFamily: "Arial",
    }).setOrigin(0.5);

    this.load.on("progress", (value: number) => {
      try {
        barFill.width = Math.max(1, barW * value);
        statusText.setText(`Loading... ${Math.round(value * 100)}%`);
      } catch (_) { /* protect the loader pipeline */ }
    });

    // 地图信息已在 main.tsx 创建 Phaser 前拉取，这里同步排入当前激活图资产（单图世界用根路径）。
    const { tmj, background } = mapAssetUrls();
    this.load.json("world-map", tmj);
    this.load.image("world-base", background);

    const charIds = await this.fetchCharacterManifest();
    for (const charId of charIds) {
      this.load.spritesheet(charId, `/assets/characters/${charId}/spritesheet.png`, {
        frameWidth: SPRITE_FRAME_WIDTH,
        frameHeight: SPRITE_FRAME_HEIGHT,
      });
    }
  }

  create() {
    for (const key of this.textures.getTextureKeys()) {
      if (key === "world-base" || key.startsWith("char_")) {
        this.textures.get(key).setFilter(Phaser.Textures.FilterMode.LINEAR);
      }
    }
    console.log("[BootScene] Loading complete, starting WorldScene");
    this.scene.start("WorldScene");
  }
}
