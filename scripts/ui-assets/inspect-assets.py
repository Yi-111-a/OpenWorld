"""Inspect the seven UI master sheets (read-only).

Reports per-image metadata (size, mode, alpha, file size), confirms the
checkerboard fake-transparency, detects candidate component bounding boxes via
the shared keying module, and writes:

  * scripts/ui-assets/_candidates/<sheet>.json   (candidate rects, for review)
  * scripts/ui-assets/_candidates/<sheet>.overlay.png
        (the keyed image with numbered red boxes, so a human can verify counts)

This script NEVER modifies the source images and writes nothing into the
source/ or generated/ trees.
"""

from __future__ import annotations

import json
import os
import sys

from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import keying  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SOURCE_DIR = os.path.join(
    ROOT, "client", "public", "assets", "ui", "worldx-wood", "source"
)
OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "_candidates")

SHEETS = [
    "01-panels.png", "02-buttons.png", "03-hud.png", "04-dialogue.png",
    "05-shop.png", "06-quests.png", "07-icons.png",
]


def checkerboard(size, square=12):
    w, h = size
    img = Image.new("RGB", size, (245, 245, 245))
    d = ImageDraw.Draw(img)
    for y in range(0, h, square):
        for x in range(0, w, square):
            if ((x // square) + (y // square)) % 2 == 0:
                d.rectangle([x, y, x + square, y + square], fill=(210, 210, 210))
    return img


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    summary = []
    for sheet in SHEETS:
        path = os.path.join(SOURCE_DIR, sheet)
        pil = Image.open(path)
        has_alpha = "A" in pil.getbands()
        rgb = keying.load_rgb(path)
        bg = keying.background_mask(rgb)
        comps = keying.foreground_components(rgb)
        bg_frac = float(bg.mean())
        name = os.path.splitext(sheet)[0]

        # Candidate JSON
        cand = {
            "sheet": sheet,
            "size": list(rgb.size),
            "mode": pil.mode,
            "hasAlpha": has_alpha,
            "fileBytes": os.path.getsize(path),
            "backgroundFraction": round(bg_frac, 4),
            "componentCount": len(comps),
            "components": comps,
        }
        with open(os.path.join(OUT_DIR, f"{name}.json"), "w", encoding="utf-8") as f:
            json.dump(cand, f, indent=2)

        # Overlay for visual verification (keyed onto a checkerboard).
        keyed = keying.keyed_rgba(rgb)
        board = checkerboard(rgb.size).convert("RGBA")
        board.alpha_composite(keyed)
        overlay = board.convert("RGB")
        d = ImageDraw.Draw(overlay)
        for i, c in enumerate(comps):
            d.rectangle([c["left"], c["top"], c["right"], c["bottom"]],
                        outline=(220, 30, 30), width=2)
            d.text((c["left"] + 3, c["top"] + 2), str(i), fill=(200, 0, 0))
        overlay.save(os.path.join(OUT_DIR, f"{name}.overlay.png"))

        print(f"{sheet}: {rgb.size} mode={pil.mode} alpha={has_alpha} "
              f"bgFrac={bg_frac:.3f} components={len(comps)}")
        summary.append(cand)

    with open(os.path.join(OUT_DIR, "_summary.json"), "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)
    print(f"\nWrote candidates + overlays to {OUT_DIR}")


if __name__ == "__main__":
    main()
