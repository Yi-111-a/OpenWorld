"""Build audit-only preview / contact-sheet images for the cropped assets.

Lays every generated PNG on a checkerboard (so transparency is visible), labels
each with its filename, and keeps state variants of a component on the same row.
Writes one preview per group plus a combined contact sheet. These previews are
for human review ONLY and are never referenced by the game.
"""

from __future__ import annotations

import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
GEN_DIR = os.path.join(ROOT, "client", "public", "assets", "ui",
                       "worldx-wood", "generated")
PREV_DIR = os.path.join(ROOT, "client", "public", "assets", "ui",
                        "worldx-wood", "previews")

GROUPS = ["panels", "buttons", "hud", "dialogue", "shop", "quests", "icons"]

CELL_W, CELL_H = 200, 200      # thumbnail box
LABEL_H = 26
PAD = 14
COLS = 6
BG = (54, 54, 60)
HEADER = (236, 222, 196)


def font(size):
    for name in ("DejaVuSans.ttf", "arial.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


F_LABEL = font(13)
F_HEAD = font(22)


def checker_cell(w, h, square=10):
    img = Image.new("RGBA", (w, h), (200, 200, 200, 255))
    d = ImageDraw.Draw(img)
    for y in range(0, h, square):
        for x in range(0, w, square):
            if ((x // square) + (y // square)) % 2 == 0:
                d.rectangle([x, y, x + square, y + square], fill=(168, 168, 168, 255))
    return img


def fit(im, max_w, max_h):
    scale = min(max_w / im.width, max_h / im.height, 1.0)
    if scale < 1.0:
        return im.resize((max(1, int(im.width * scale)),
                          max(1, int(im.height * scale))), Image.NEAREST)
    return im


def load_group(group):
    """Return ordered (name, image) using the crop-result order when available."""
    order = []
    cr = os.path.join(HERE, "_candidates", "_crop-result.json")
    if os.path.exists(cr):
        rows = json.load(open(cr, encoding="utf-8"))
        order = [r["name"] for r in rows if r["group"] == group]
    d = os.path.join(GEN_DIR, group)
    files = {os.path.splitext(f)[0]: f for f in os.listdir(d) if f.endswith(".png")}
    names = [n for n in order if n in files] + \
            [n for n in sorted(files) if n not in order]
    return [(n, Image.open(os.path.join(d, files[n])).convert("RGBA"))
            for n in names]


def render_group(group, items, cols=COLS):
    rows = (len(items) + cols - 1) // cols
    cw = CELL_W + PAD
    ch = CELL_H + LABEL_H + PAD
    W = cols * cw + PAD
    H = rows * ch + PAD
    canvas = Image.new("RGBA", (W, H), BG + (255,))
    d = ImageDraw.Draw(canvas)
    for i, (name, im) in enumerate(items):
        r, c = divmod(i, cols)
        x = PAD + c * cw
        y = PAD + r * ch
        cell = checker_cell(CELL_W, CELL_H)
        thumb = fit(im, CELL_W - 8, CELL_H - 8)
        cell.alpha_composite(thumb, ((CELL_W - thumb.width) // 2,
                                     (CELL_H - thumb.height) // 2))
        canvas.alpha_composite(cell, (x, y))
        d.rectangle([x, y, x + CELL_W, y + CELL_H], outline=(90, 90, 96), width=1)
        label = name if len(name) <= 30 else name[:29] + "…"
        d.text((x + 2, y + CELL_H + 5), label, fill=(225, 225, 225), font=F_LABEL)
    return canvas


def main():
    os.makedirs(PREV_DIR, exist_ok=True)
    sections = []
    for group in GROUPS:
        items = load_group(group)
        cols = 8 if group == "icons" else COLS
        img = render_group(group, items, cols=cols)
        img.convert("RGB").save(os.path.join(PREV_DIR, f"preview-{group}.png"))
        print(f"preview-{group}.png  ({len(items)} assets)")
        sections.append((group, img))

    # Combined contact sheet: stacked sections with headers.
    width = max(img.width for _, img in sections)
    head_h = 44
    total_h = sum(img.height + head_h for _, img in sections) + PAD
    sheet = Image.new("RGBA", (width, total_h), (34, 34, 38, 255))
    d = ImageDraw.Draw(sheet)
    y = PAD
    for group, img in sections:
        d.rectangle([0, y, width, y + head_h - 6], fill=(70, 58, 40))
        d.text((PAD, y + 10), f"{group.upper()}  ({0}) ".replace("(0)",
               f"({len(load_group(group))})"), fill=HEADER, font=F_HEAD)
        y += head_h
        sheet.alpha_composite(img, (0, y))
        y += img.height
    sheet.convert("RGB").save(os.path.join(PREV_DIR, "asset-contact-sheet.png"))
    print(f"asset-contact-sheet.png  ({sheet.width}x{sheet.height})")


if __name__ == "__main__":
    main()
