"""Crop the master sheets into individual transparent PNGs.

Reads the committed rectangles in asset-regions.json, keys out the checkerboard
background (shared keying module), trims each crop to its real content, and
re-pads with a uniform transparent safety margin. Members of a state-group
(button normal/hover/pressed/disabled, item-slot states, dialogue options,
continue-arrow frames, icons, ...) are normalised to one shared canvas so the
UI never jitters between states.

Guarantees / non-goals:
  * never reads or writes the source/ sheets except read-only;
  * writes only under generated/<group>/;
  * deterministic — same inputs produce byte-identical outputs;
  * preserves wood-frame drop-shadows and anti-aliased edges (the keyer keeps
    them opaque), and only trims fully-transparent margins.
"""

from __future__ import annotations

import json
import os
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import keying  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SOURCE_DIR = os.path.join(ROOT, "client", "public", "assets", "ui",
                          "worldx-wood", "source")
GEN_DIR = os.path.join(ROOT, "client", "public", "assets", "ui",
                       "worldx-wood", "generated")

PAD = 8        # transparent safety margin (px) added back after trimming
ICON_PAD = 10  # icons get a slightly larger margin on a square canvas


def content_bbox(rgba: Image.Image):
    """Tight bbox of non-transparent pixels, or None if fully transparent."""
    alpha = np.asarray(rgba)[:, :, 3]
    ys, xs = np.where(alpha > 0)
    if xs.size == 0:
        return None
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def trimmed(rgba: Image.Image):
    bb = content_bbox(rgba)
    if bb is None:
        return None
    return rgba.crop(bb)


def place_centered(content: Image.Image, canvas_w: int, canvas_h: int):
    out = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 0))
    x = (canvas_w - content.width) // 2
    y = (canvas_h - content.height) // 2
    out.alpha_composite(content, (x, y))
    return out


def main():
    regions = json.load(open(os.path.join(HERE, "asset-regions.json"),
                              encoding="utf-8"))
    keyed_cache: dict[str, Image.Image] = {}
    written = 0
    manifest_rows = []

    for group_key, group in regions.items():
        if group_key == "_doc":
            continue
        sheet = group["sheet"]
        out_sub = group["out"]
        out_dir = os.path.join(GEN_DIR, out_sub)
        os.makedirs(out_dir, exist_ok=True)

        if sheet not in keyed_cache:
            keyed_cache[sheet] = keying.keyed_rgba(
                keying.load_rgb(os.path.join(SOURCE_DIR, sheet)))
        keyed = keyed_cache[sheet]

        # First pass: crop + trim every region, collect by state-group.
        items = []  # (name, group_tag, trimmed_rgba)
        for r in group["regions"]:
            l, t, rt, b = r["rect"]
            sub = keyed.crop((l, t, rt, b))
            tr = trimmed(sub)
            if tr is None:
                print(f"  WARN empty after trim: {r['name']}")
                continue
            items.append((r["name"], r.get("group"), tr))

        # Compute shared canvas size per state-group.
        group_dims: dict[str, tuple[int, int]] = {}
        for name, tag, tr in items:
            if not tag:
                continue
            w, h = group_dims.get(tag, (0, 0))
            group_dims[tag] = (max(w, tr.width), max(h, tr.height))

        # Second pass: pad / normalise and save.
        for name, tag, tr in items:
            if tag:
                pad = ICON_PAD if tag == "icon" else PAD
                gw, gh = group_dims[tag]
                if tag == "icon":
                    side = max(gw, gh) + 2 * pad
                    out = place_centered(tr, side, side)
                else:
                    out = place_centered(tr, gw + 2 * pad, gh + 2 * pad)
            else:
                out = place_centered(tr, tr.width + 2 * PAD, tr.height + 2 * PAD)

            path = os.path.join(out_dir, f"{name}.png")
            out.save(path)
            written += 1
            manifest_rows.append({
                "group": group_key, "name": name,
                "path": f"/assets/ui/worldx-wood/generated/{out_sub}/{name}.png",
                "width": out.width, "height": out.height,
                "stateGroup": tag,
            })

        print(f"{group_key}: wrote {len(items)} -> generated/{out_sub}/")

    with open(os.path.join(HERE, "_candidates", "_crop-result.json"), "w",
              encoding="utf-8") as f:
        json.dump(manifest_rows, f, indent=2)
    print(f"\nTotal written: {written}")


if __name__ == "__main__":
    main()
